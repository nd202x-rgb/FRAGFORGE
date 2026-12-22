import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { queueOrderEmails, queueOrderStatusUpdateForOrder, type OrderEmailFacts } from "./email";
import { encryptJsonForStorage } from "./pii";
import { assertNoPrivateFields } from "./dto";
import { assertCustomerSafeNote, assertCustomerSafeText, assertNoConfiguredSupplierName } from "./privacy";
import { convertMinorAmount } from "./pricing-core";
import { calculateProductPrice, latestFxRate, selectSupplyForProduct } from "./pricing";
import {
  activeReservedQuantitySql,
  PAYMENT_STOCK_HOLD,
  releaseOrderStockReservations,
} from "./stock";
import { getPaymentProvider } from "./payments";
import type { OrderStatus, PublicCheckoutQuoteDTO, PublicOrderDTO, PublicOrderSummaryDTO } from "./types";
import { requiredSingleLineString, singleLineString } from "../validation";

const addressSchema = z.object({
  fullName: requiredSingleLineString(2, 160),
  line1: requiredSingleLineString(2, 240),
  line2: singleLineString(240).default(""),
  city: requiredSingleLineString(1, 120),
  region: singleLineString(120).default(""),
  postalCode: singleLineString(40).default(""),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  phone: singleLineString(60).default(""),
});

const createOrderSchema = z.object({
  cartId: z.number().int().positive(),
  userId: z.number().int().positive(),
  customerEmail: z.string().email().max(240),
  customerName: requiredSingleLineString(2, 160),
  shippingAddress: addressSchema,
  idempotencyKey: z.string().min(8).max(160),
  shippingRateId: z.number().int().positive().optional(),
  quoteHash: z.string().regex(/^[a-f0-9]{64}$/),
});

export type CreateOrderInput = z.input<typeof createOrderSchema>;

interface CartItemRow {
  id: number;
  product_id: number;
  variant_id: number | null;
  quantity: number;
  slug: string | null;
  title: string | null;
  product_status: string | null;
  content_rights_status: string | null;
  authenticity_status: string | null;
  variant_name: string | null;
  variant_stock_status: string | null;
  variant_active: number | null;
  sku: string | null;
}

function orderNumber(): string {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `FF-${date}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function supplyAvailability(
  db: DatabaseSync,
  productId: number,
  variantId: number | null,
): { availability_state: string; stock_quantity: number | null } {
  const row = selectSupplyForProduct(db, productId, variantId);
  if (!row) throw new Error("Product availability has not been verified for the exact product variant");
  return { availability_state: row.availability_state, stock_quantity: row.stock_quantity };
}

function shippingForCountry(
  db: DatabaseSync,
  countryCode: string,
  requestedRateId?: number,
): {
  zoneId: number;
  rateId: number;
  priceMinor: number;
  currency: string;
  notice: string;
} {
  const zone = db
    .prepare(
      `SELECT z.id, z.import_duty_notice FROM shop_shipping_zones z
       JOIN shop_shipping_zone_countries c ON c.zone_id = z.id
       WHERE c.country_code = ? AND z.active = 1`,
    )
    .get(countryCode) as { id: number; import_duty_notice: string } | undefined;
  if (!zone) throw new Error(`Shipping to ${countryCode} is not currently supported`);

  const rate = requestedRateId
    ? (db
        .prepare(
          `SELECT id, price_minor, currency FROM shop_shipping_rates
           WHERE id = ? AND zone_id = ? AND active = 1`,
        )
        .get(requestedRateId, zone.id) as
        | { id: number; price_minor: number; currency: string }
        | undefined)
    : (db
        .prepare(
          `SELECT id, price_minor, currency FROM shop_shipping_rates
           WHERE zone_id = ? AND active = 1 ORDER BY price_minor ASC, id ASC LIMIT 1`,
        )
        .get(zone.id) as { id: number; price_minor: number; currency: string } | undefined);
  if (!rate) throw new Error(`No active shipping rate exists for ${countryCode}`);
  assertCustomerSafeText(zone.import_duty_notice, "Import duty notice");
  return {
    zoneId: zone.id,
    rateId: rate.id,
    priceMinor: rate.price_minor,
    currency: rate.currency,
    notice: zone.import_duty_notice,
  };
}

function createSupplierPurchasePlans(db: DatabaseSync, orderId: number): void {
  const order = db
    .prepare("SELECT country_code AS countryCode FROM shop_orders WHERE id = ?")
    .get(orderId) as { countryCode: string } | undefined;
  if (!order) throw new Error("Order missing for supplier purchase planning");
  const items = db
    .prepare("SELECT id, product_id, variant_id FROM shop_order_items WHERE order_id = ?")
    .all(orderId) as Array<{ id: number; product_id: number | null; variant_id: number | null }>;
  const destinationQuery = db.prepare(
    `SELECT shipping_cost_minor, currency FROM shop_product_supply_destinations
     WHERE supply_id = ? AND country_code = ? AND verified_at IS NOT NULL`,
  );
  const insert = db.prepare(
    `INSERT INTO shop_supplier_orders (
      order_id, order_item_id, supplier_id, supplier_product_url, purchase_cost_minor,
      shipping_cost_minor, other_cost_minor, currency, destination_country_code, status, admin_approved
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_purchased', 0)`,
  );
  for (const item of items) {
    if (!item.product_id) continue;
    const supply = selectSupplyForProduct(db, item.product_id, item.variant_id);
    if (!supply) throw new Error("Missing exact verified private supplier purchase data for order item");
    const destination = destinationQuery.get(supply.id, order.countryCode) as
      | { shipping_cost_minor: number | null; currency: string | null }
      | undefined;
    if (!destination) throw new Error("Missing verified destination supplier shipping facts for order item");
    if (!destination.currency || destination.currency !== supply.cost_currency) {
      throw new Error("Supplier destination shipping currency is missing or differs from supplier cost currency");
    }
    if (destination.shipping_cost_minor === null) {
      throw new Error("Exact verified destination supplier shipping cost is missing for order item; supplier purchase cost cannot inherit base shipping");
    }
    insert.run(
      orderId,
      item.id,
      supply.supplier_id,
      supply.supplier_product_url,
      supply.cost_minor,
      destination.shipping_cost_minor,
      supply.other_cost_minor,
      supply.cost_currency,
      order.countryCode,
    );
  }
}

interface ServerCheckoutPricing {
  cart: { id: number; user_id: number | null; currency: string; status: string };
  items: CartItemRow[];
  pricedItems: Array<{ item: CartItemRow; unitPriceMinor: number; lineTotalMinor: number; supplyId: number }>;
  currency: string;
  subtotalMinor: number;
  shipping: { zoneId: number; rateId: number; priceMinor: number; currency: string; notice: string };
  shippingMinor: number;
  totalMinor: number;
}

/** Shared server-side checkout calculation used by quote review and order creation. */
function calculateServerCheckoutPricing(
  db: DatabaseSync,
  input: { cartId: number; userId: number; countryCode: string; shippingRateId?: number },
): ServerCheckoutPricing {
  const cart = db
    .prepare("SELECT id, user_id, currency, status FROM shop_carts WHERE id = ?")
    .get(input.cartId) as
    | { id: number; user_id: number | null; currency: string; status: string }
    | undefined;
  if (!cart || cart.status !== "active" || cart.user_id !== input.userId) {
    throw new Error("Cart is not owned by this customer or is no longer active");
  }

  const items = db
    .prepare(
      `SELECT i.id, i.product_id, i.variant_id, i.quantity, p.slug, p.title,
              p.status AS product_status, p.content_rights_status, p.authenticity_status,
              v.name AS variant_name, v.stock_status AS variant_stock_status, v.is_active AS variant_active, v.sku
       FROM shop_cart_items i
       LEFT JOIN shop_products p ON p.id = i.product_id
       LEFT JOIN shop_product_variants v ON v.id = i.variant_id AND v.product_id = p.id
       WHERE i.cart_id = ? ORDER BY i.id ASC`,
    )
    .all(input.cartId) as unknown as CartItemRow[];
  if (items.length === 0) throw new Error("Cart is empty");
  const invalidItem = items.find((item) => {
    if (!item.slug || !item.title || item.product_status !== "published") return true;
    if (!["approved", "licensed", "supplier_provided"].includes(item.content_rights_status ?? "")) return true;
    if (!["genuine_evidence", "licensed", "not_applicable"].includes(item.authenticity_status ?? "")) return true;
    if (item.variant_id && (!item.variant_name || item.variant_active !== 1)) return true;
    if (item.variant_id && item.variant_stock_status === "out_of_stock") return true;
    return false;
  });
  if (invalidItem) {
    throw new Error(
      `${invalidItem.title ?? "A cart product"} is no longer valid for purchase. Remove the unavailable cart item explicitly before checkout; no partial order was created.`,
    );
  }

  let currency: string | null = null;
  let subtotalMinor = 0;
  const pricedItems = items.map((item) => {
    if (item.variant_id && !item.variant_name) throw new Error("Product variant is unavailable");
    if (!item.variant_id) {
      const variantCount = db
        .prepare("SELECT COUNT(*) AS count FROM shop_product_variants WHERE product_id = ? AND is_active = 1")
        .get(item.product_id) as { count: number };
      if (Number(variantCount.count) > 0) throw new Error(`${item.title} requires a variant selection`);
    }
    const availability = supplyAvailability(db, item.product_id, item.variant_id);
    if (!["available", "low_stock"].includes(availability.availability_state)) {
      throw new Error(`${item.title} is not currently available`);
    }
    if (availability.stock_quantity !== null && availability.stock_quantity < item.quantity) {
      throw new Error(`Insufficient verified supplier stock for ${item.title}`);
    }
    const price = calculateProductPrice({
      productId: item.product_id,
      variantId: item.variant_id,
      destinationCountryCode: input.countryCode,
      db,
    });
    currency = currency ?? price.targetCurrency;
    if (currency !== price.targetCurrency) {
      throw new Error("Mixed-currency carts are not supported in the initial checkout");
    }
    const lineTotalMinor = price.sellingPriceMinor * item.quantity;
    subtotalMinor += lineTotalMinor;
    return { item, unitPriceMinor: price.sellingPriceMinor, lineTotalMinor, supplyId: price.supplyId };
  });
  if (!currency) throw new Error("Unable to determine order currency");

  const shipping = shippingForCountry(db, input.countryCode, input.shippingRateId);
  const shippingMinor = shipping.currency === currency
    ? shipping.priceMinor
    : convertMinorAmount(
        shipping.priceMinor,
        latestFxRate(db, shipping.currency, currency),
      );
  const totalMinor = subtotalMinor + shippingMinor;
  return { cart, items, pricedItems, currency, subtotalMinor, shipping, shippingMinor, totalMinor };
}

function quoteHashForPricing(
  pricing: ServerCheckoutPricing,
  countryCode: string,
): string {
  const canonical = {
    cartId: pricing.cart.id,
    countryCode,
    shippingRateId: pricing.shipping.rateId,
    currency: pricing.currency,
    items: pricing.pricedItems.map(({ item, unitPriceMinor, lineTotalMinor }) => ({
      productId: item.product_id,
      variantId: item.variant_id,
      quantity: item.quantity,
      unitPriceMinor,
      lineTotalMinor,
    })),
    subtotalMinor: pricing.subtotalMinor,
    shippingMinor: pricing.shippingMinor,
    taxMinor: 0,
    totalMinor: pricing.totalMinor,
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/** Exact customer-review quote. It contains only public selling amounts. */
export function calculateCheckoutQuote(options: {
  cartId: number;
  userId: number;
  countryCode: string;
  shippingRateId?: number;
  db?: DatabaseSync;
}): PublicCheckoutQuoteDTO {
  const db = options.db ?? getDb();
  const pricing = calculateServerCheckoutPricing(db, {
    cartId: options.cartId,
    userId: options.userId,
    countryCode: options.countryCode,
    shippingRateId: options.shippingRateId,
  });
  return {
    cartId: pricing.cart.id,
    countryCode: options.countryCode,
    shippingRateId: pricing.shipping.rateId,
    currency: pricing.currency,
    items: pricing.pricedItems.map(({ item, unitPriceMinor, lineTotalMinor }) => ({
      productId: item.product_id,
      variantId: item.variant_id,
      productTitle: item.title as string,
      variantName: item.variant_name ?? null,
      quantity: item.quantity,
      unitPrice: { amountMinor: unitPriceMinor, currency: pricing.currency },
      lineTotal: { amountMinor: lineTotalMinor, currency: pricing.currency },
    })),
    subtotal: { amountMinor: pricing.subtotalMinor, currency: pricing.currency },
    shipping: { amountMinor: pricing.shippingMinor, currency: pricing.currency },
    tax: { amountMinor: 0, currency: pricing.currency },
    total: { amountMinor: pricing.totalMinor, currency: pricing.currency },
    quoteHash: quoteHashForPricing(pricing, options.countryCode),
  };
}

/** Recomputes the current server quote and proves the customer reviewed this exact total. */
export function assertCheckoutQuoteMatches(options: {
  cartId: number;
  userId: number;
  countryCode: string;
  shippingRateId?: number;
  quoteHash: string;
  db?: DatabaseSync;
}): void {
  const quote = calculateCheckoutQuote(options);
  if (quote.quoteHash !== options.quoteHash) {
    throw new Error("Checkout totals changed after review. Reload the exact server quote before placing the order");
  }
}

/**
 * Atomically validates the cart, recalculates all prices server-side, creates
 * immutable public order snapshots, payment placeholder, supplier purchase
 * checklist rows, initial status event and deduplicated email outbox rows.
 */
export function createOrderFromCart(
  input: CreateOrderInput,
  db: DatabaseSync = getDb(),
): { orderId: number; orderNumber: string; idempotentReplay: boolean } {
  const parsed = createOrderSchema.parse(input);
  // Client idempotency keys are scoped to the authenticated customer before
  // using the global SQLite uniqueness constraint, preventing cross-account key
  // collisions or replay of another customer's order reference.
  const scopedIdempotencyKey = `shop-order:user:${parsed.userId}:${parsed.idempotencyKey}`;
  const existing = db
    .prepare("SELECT id, order_number FROM shop_orders WHERE idempotency_key = ?")
    .get(scopedIdempotencyKey) as { id: number; order_number: string } | undefined;
  if (existing) return { orderId: existing.id, orderNumber: existing.order_number, idempotentReplay: true };

  db.exec("BEGIN IMMEDIATE");
  try {
    const existingInTransaction = db
      .prepare("SELECT id, order_number FROM shop_orders WHERE idempotency_key = ?")
      .get(scopedIdempotencyKey) as { id: number; order_number: string } | undefined;
    if (existingInTransaction) {
      db.exec("COMMIT");
      return {
        orderId: existingInTransaction.id,
        orderNumber: existingInTransaction.order_number,
        idempotentReplay: true,
      };
    }
    const pricing = calculateServerCheckoutPricing(db, {
      cartId: parsed.cartId,
      userId: parsed.userId,
      countryCode: parsed.shippingAddress.countryCode,
      shippingRateId: parsed.shippingRateId,
    });
    const { pricedItems, subtotalMinor, shipping, shippingMinor, totalMinor } = pricing;
    if (quoteHashForPricing(pricing, parsed.shippingAddress.countryCode) !== parsed.quoteHash) {
      throw new Error("Checkout totals changed after review. Reload the exact server quote before placing the order");
    }
    const currency = pricing.currency;
    const number = orderNumber();

    const orderResult = db
      .prepare(
        `INSERT INTO shop_orders (
          order_number, user_id, cart_id, customer_email, customer_name, status, payment_status,
          currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code,
          shipping_zone_id, shipping_rate_id, import_duty_notice, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        number,
        parsed.userId,
        parsed.cartId,
        parsed.customerEmail,
        parsed.customerName,
        currency,
        subtotalMinor,
        shippingMinor,
        totalMinor,
        parsed.shippingAddress.countryCode,
        shipping.zoneId,
        shipping.rateId,
        shipping.notice,
        scopedIdempotencyKey,
      );
    const orderId = Number(orderResult.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO shop_order_items (
        order_id, product_id, variant_id, product_slug, product_title, variant_name, sku,
        quantity, unit_price_minor, line_total_minor, currency
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const stockQuery = db.prepare(
      `SELECT stock_quantity - COALESCE((
         ${activeReservedQuantitySql("shop_product_supply.id")}
       ), 0) AS stockQuantity
       FROM shop_product_supply WHERE id = ?`,
    );
    const insertReservation = db.prepare(
      "INSERT INTO shop_stock_reservations (order_item_id, supply_id, quantity, status, expires_at) VALUES (?, ?, ?, 'active', datetime('now', ?))",
    );
    for (const { item, unitPriceMinor, lineTotalMinor, supplyId } of pricedItems) {
      const itemResult = insertItem.run(
        orderId,
        item.product_id,
        item.variant_id,
        item.slug as string,
        item.title as string,
        item.variant_name,
        item.sku,
        item.quantity,
        unitPriceMinor,
        lineTotalMinor,
        currency,
      );
      // The initial cart validation is not sufficient by itself because two
      // lines may share one supply row. Inside BEGIN IMMEDIATE, each reservation
      // re-reads supplier stock minus all committed/in-transaction reservations
      // before insertion. SQLite serializes writers, so concurrent or repeated
      // carts cannot collectively oversell finite verified stock.
      const supplyStock = stockQuery.get(supplyId) as { stockQuantity: number | null } | undefined;
      if (supplyStock?.stockQuantity !== null && supplyStock?.stockQuantity !== undefined) {
        if (supplyStock.stockQuantity < item.quantity) {
          throw new Error(`Insufficient verified supplier stock for ${item.title}`);
        }
        insertReservation.run(Number(itemResult.lastInsertRowid), supplyId, item.quantity, PAYMENT_STOCK_HOLD);
      }
    }

    const encryptedAddress = encryptJsonForStorage(parsed.shippingAddress);
    db.prepare(
      `INSERT INTO shop_order_addresses (
        order_id, address_type, full_name, line1, line2, city, region, postal_code, country_code, phone,
        encryption_key_id, encrypted_payload
      ) VALUES (?, 'shipping', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      orderId,
      encryptedAddress ? "" : parsed.shippingAddress.fullName,
      encryptedAddress ? "" : parsed.shippingAddress.line1,
      encryptedAddress ? "" : parsed.shippingAddress.line2,
      encryptedAddress ? "" : parsed.shippingAddress.city,
      encryptedAddress ? "" : parsed.shippingAddress.region,
      encryptedAddress ? "" : parsed.shippingAddress.postalCode,
      parsed.shippingAddress.countryCode,
      encryptedAddress ? "" : parsed.shippingAddress.phone,
      encryptedAddress?.keyId ?? null,
      encryptedAddress?.ciphertext ?? null,
    );

    const paymentProvider = getPaymentProvider();
    const initialPaymentNote = paymentProvider.isEnabled()
      ? "Order recorded; hosted payment has not yet been verified by the payment provider"
      : "Order recorded; payment provider is not enabled for automatic capture";
    db.prepare(
      `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
       VALUES (?, 'pending', ?, 'system', NULL)`,
    ).run(orderId, initialPaymentNote);

    db.prepare(
      `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, idempotency_key, live_mode)
       VALUES (?, ?, 'disabled', ?, ?, ?, ?)`,
    ).run(
      orderId,
      process.env.SHOP_PAYMENT_PROVIDER?.trim() || "disabled",
      totalMinor,
      currency,
      `order:${number}:payment`,
      paymentProvider.configuredLiveMode?.() ? 1 : 0,
    );

    createSupplierPurchasePlans(db, orderId);

    const facts: OrderEmailFacts = {
      orderNumber: number,
      customerName: parsed.customerName,
      customerEmail: parsed.customerEmail,
      customerCountry: parsed.shippingAddress.countryCode,
      shippingAddressLines: [
        parsed.shippingAddress.fullName,
        parsed.shippingAddress.line1,
        parsed.shippingAddress.line2,
        `${parsed.shippingAddress.city}${parsed.shippingAddress.region ? `, ${parsed.shippingAddress.region}` : ""} ${parsed.shippingAddress.postalCode}`.trim(),
        parsed.shippingAddress.countryCode,
        parsed.shippingAddress.phone,
      ].filter(Boolean),
      products: pricedItems.map(({ item, unitPriceMinor }) => ({
        name: item.variant_name ? `${item.title as string} — ${item.variant_name}` : (item.title as string),
        quantity: item.quantity,
        unitPriceMinor,
      })),
      subtotalMinor,
      shippingMinor,
      totalMinor,
      currency,
      paymentStatus: "unpaid",
      orderStatus: "pending",
      createdAt: new Date().toISOString(),
    };
    queueOrderEmails(db, orderId, facts);

    db.prepare("UPDATE shop_carts SET status = 'converted', updated_at = datetime('now') WHERE id = ?").run(
      parsed.cartId,
    );
    db.exec("COMMIT");
    return { orderId, orderNumber: number, idempotentReplay: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Customer-safe order DTO; no addresses, supplier data, costs, profit or payment internals. */
export function getPublicOrderForUser(
  orderNumberValue: string,
  userId: number,
  db: DatabaseSync = getDb(),
): PublicOrderDTO | null {
  const order = db
    .prepare(
      `SELECT id, order_number, status, payment_status, currency, subtotal_minor, shipping_minor,
              tax_minor, total_minor, country_code, import_duty_notice, created_at
       FROM shop_orders WHERE order_number = ? AND user_id = ?`,
    )
    .get(orderNumberValue, userId) as
    | {
        id: number;
        order_number: string;
        status: OrderStatus;
        payment_status: PublicOrderDTO["paymentStatus"];
        currency: string;
        subtotal_minor: number;
        shipping_minor: number;
        tax_minor: number;
        total_minor: number;
        country_code: string;
        import_duty_notice: string;
        created_at: string;
      }
    | undefined;
  if (!order) return null;
  const items = db
    .prepare(
      `SELECT i.id, i.product_slug, i.product_title, i.variant_name, i.sku, i.quantity, i.unit_price_minor,
              i.line_total_minor, i.currency
       FROM shop_order_items i JOIN shop_orders o ON o.id = i.order_id
       WHERE o.order_number = ? ORDER BY i.id ASC`,
    )
    .all(orderNumberValue) as Array<{
    id: number;
    product_slug: string;
    product_title: string;
    variant_name: string | null;
    sku: string | null;
    quantity: number;
    unit_price_minor: number;
    line_total_minor: number;
    currency: string;
  }>;
  const cancelledItemIds = new Set(resolvedCancelledOrderItemIds(db, order.id, order.payment_status));
  const statusEvents = db
    .prepare(
      `SELECT status, note, actor_type, created_at FROM shop_order_status_events
       WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(order.id) as Array<{
    status: OrderStatus;
    note: string;
    actor_type: PublicOrderDTO["statusEvents"][number]["actorType"];
    created_at: string;
  }>;
  const shipments = db
    .prepare(
      `SELECT carrier, tracking_number, status, shipped_at, delivered_at, public_note
       FROM shop_shipments WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(order.id) as Array<{
    carrier: string;
    tracking_number: string;
    status: PublicOrderDTO["shipments"][number]["status"];
    shipped_at: string | null;
    delivered_at: string | null;
    public_note: string;
  }>;
  const supplierNames = (db.prepare("SELECT name FROM shop_suppliers").all() as Array<{ name: string }>).map((row) => row.name);
  assertNoConfiguredSupplierName(order.import_duty_notice, "Import duty notice", supplierNames);
  for (const event of statusEvents) assertNoConfiguredSupplierName(event.note, "Customer order status note", supplierNames);
  for (const shipment of shipments) assertNoConfiguredSupplierName(shipment.public_note, "Shipment note", supplierNames);

  const dto: PublicOrderDTO = {
    orderNumber: order.order_number,
    status: order.status,
    paymentStatus: order.payment_status,
    currency: order.currency,
    subtotal: { amountMinor: order.subtotal_minor, currency: order.currency },
    shipping: { amountMinor: order.shipping_minor, currency: order.currency },
    tax: { amountMinor: order.tax_minor, currency: order.currency },
    total: { amountMinor: order.total_minor, currency: order.currency },
    countryCode: order.country_code,
    importDutyNotice: order.import_duty_notice,
    items: items.map((item) => ({
      productSlug: item.product_slug,
      productTitle: item.product_title,
      variantName: item.variant_name,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: { amountMinor: item.unit_price_minor, currency: item.currency },
      lineTotal: { amountMinor: item.line_total_minor, currency: item.currency },
      cancelledAfterRefund: cancelledItemIds.has(item.id),
    })),
    statusEvents: statusEvents.map((event) => ({
      status: event.status,
      note: event.note,
      actorType: event.actor_type,
      createdAt: event.created_at,
    })),
    shipments: shipments.map((shipment) => ({
      carrier: shipment.carrier,
      trackingNumber: shipment.tracking_number,
      status: shipment.status,
      shippedAt: shipment.shipped_at,
      deliveredAt: shipment.delivered_at,
      publicNote: shipment.public_note,
    })),
    createdAt: order.created_at,
  };
  assertNoPrivateFields(dto, "payload", true);
  return dto;
}

/** Customer-safe order history summary; no addresses or private commerce data. */
export function listPublicOrdersForUser(
  userId: number,
  db: DatabaseSync = getDb(),
): PublicOrderSummaryDTO[] {
  const rows = db
    .prepare(
      `SELECT o.order_number, o.status, o.payment_status, o.currency, o.total_minor, o.created_at,
              COALESCE(SUM(i.quantity), 0) AS item_count
       FROM shop_orders o
       LEFT JOIN shop_order_items i ON i.order_id = o.id
       WHERE o.user_id = ?
       GROUP BY o.id
       ORDER BY o.id DESC LIMIT 100`,
    )
    .all(userId) as Array<{
    order_number: string;
    status: OrderStatus;
    payment_status: PublicOrderSummaryDTO["paymentStatus"];
    currency: string;
    total_minor: number;
    created_at: string;
    item_count: number;
  }>;
  return rows.map((row) => ({
    orderNumber: row.order_number,
    status: row.status,
    paymentStatus: row.payment_status,
    total: { amountMinor: row.total_minor, currency: row.currency },
    itemCount: Number(row.item_count),
    createdAt: row.created_at,
  }));
}

export { consumeStockReservationForSupplierPurchase, releaseOrderStockReservations } from "./stock";

const allowedTransitions: Record<OrderStatus, OrderStatus[]> = {
  pending: ["awaiting_payment", "confirmed", "cancelled"],
  awaiting_payment: ["paid", "cancelled"],
  paid: ["confirmed", "processing", "refunded"],
  confirmed: ["processing"],
  processing: ["purchased_from_supplier"],
  purchased_from_supplier: ["shipped"],
  shipped: ["delivered", "refunded"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};



/** Exact items explicitly cancelled/resolved by the latest matching partial-refund resolution. */
export function resolvedCancelledOrderItemIds(db: DatabaseSync, orderId: number, paymentStatus: string): number[] {
  if (paymentStatus !== "partially_refunded") return [];
  const payment = db
    .prepare(
      `SELECT COALESCE(SUM(refunded_minor), 0) AS refunded_minor
       FROM shop_payments WHERE order_id = ? AND status IN ('paid','partially_refunded')
         AND COALESCE(reconciliation_state, '') NOT LIKE 'duplicate_capture%'`,
    )
    .get(orderId) as { refunded_minor: number };
  const resolution = db
    .prepare(
      `SELECT cancelled_item_ids_json FROM shop_order_refund_resolutions
       WHERE order_id = ? AND refunded_minor_covered = ? AND resolution_type = 'cancel_items'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(orderId, Number(payment.refunded_minor)) as { cancelled_item_ids_json: string } | undefined;
  if (!resolution) return [];
  try {
    const parsed = JSON.parse(resolution.cancelled_item_ids_json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isSafeInteger(value) && value > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Fulfillment may use only positive provider-verified net captured money. A
 * partial refund does not automatically block or authorize fulfillment: an
 * administrator must record an explicit resolution covering the exact current
 * refunded total. Any later refund invalidates that resolution and requires a
 * fresh decision. Fully paid orders need no resolution.
 */
export function fulfillmentPaymentEligibility(
  db: DatabaseSync,
  orderId: number,
  paymentStatus: string,
): { eligible: boolean; reason: string | null } {
  const paymentReview = db
    .prepare(
      `SELECT COUNT(*) AS count FROM shop_payment_manual_reviews
       WHERE order_id = ? AND status IN ('pending','in_review')`,
    )
    .get(orderId) as { count: number };
  if (Number(paymentReview.count) > 0) {
    return { eligible: false, reason: "A payment capture or finite-stock allocation is quarantined for manual reconciliation before fulfillment" };
  }
  if (paymentStatus === "paid") return { eligible: true, reason: null };
  if (paymentStatus !== "partially_refunded") {
    return { eligible: false, reason: "Fulfillment requires a provider-verified as paid payment or an explicitly resolved partial refund" };
  }
  const payment = db
    .prepare(
      `SELECT COALESCE(SUM(amount_minor - refunded_minor), 0) AS net_minor,
              COALESCE(SUM(refunded_minor), 0) AS refunded_minor
       FROM shop_payments
       WHERE order_id = ? AND status IN ('paid','partially_refunded')
         AND COALESCE(reconciliation_state, '') NOT LIKE 'duplicate_capture%'`,
    )
    .get(orderId) as { net_minor: number; refunded_minor: number };
  if (Number(payment.net_minor) <= 0) {
    return { eligible: false, reason: "No positive net captured payment remains after provider-verified refunds" };
  }
  const resolution = db
    .prepare(
      `SELECT id FROM shop_order_refund_resolutions
       WHERE order_id = ? AND refunded_minor_covered = ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(orderId, Number(payment.refunded_minor)) as { id: number } | undefined;
  if (!resolution) {
    return {
      eligible: false,
      reason: "A partial refund requires an explicit administrator fulfillment/item-cancellation resolution covering the exact current refunded amount",
    };
  }
  return { eligible: true, reason: null };
}

export function transitionOrderStatus(options: {
  orderId: number;
  status: OrderStatus;
  note?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  if (!isAdminUser(options.actor)) throw new Error("Administrator access required");
  assertCustomerSafeNote(options.note, "status note");
  const row = db
    .prepare("SELECT status, payment_status FROM shop_orders WHERE id = ?")
    .get(options.orderId) as { status: OrderStatus; payment_status: string } | undefined;
  if (!row) throw new Error("Order not found");
  if (options.status === "paid") {
    throw new Error("Orders may only be marked paid by verified payment-provider reconciliation");
  }
  if (options.status === "refunded") {
    throw new Error("Refunded status requires verified payment-provider refund reconciliation");
  }
  if (["confirmed", "processing", "purchased_from_supplier", "shipped", "delivered"].includes(options.status)) {
    const eligibility = fulfillmentPaymentEligibility(db, options.orderId, row.payment_status);
    if (!eligibility.eligible) throw new Error(eligibility.reason ?? "Fulfillment payment eligibility failed");
  }
  if (options.status === "cancelled") {
    if (["paid", "partially_refunded", "chargeback"].includes(row.payment_status)) {
      throw new Error(
        "A paid order cannot be cancelled while the customer remains charged. Cancel/refund through the payment provider first and wait for verified refund reconciliation.",
      );
    }
    const openAttempt = db
      .prepare(
        `SELECT id FROM shop_payments
         WHERE order_id = ? AND status IN ('pending','created') AND provider_checkout_id IS NOT NULL LIMIT 1`,
      )
      .get(options.orderId);
    if (openAttempt) {
      throw new Error("An open hosted checkout must be provider-cancelled/expired before this order can be cancelled");
    }
  }
  if (!allowedTransitions[row.status].includes(options.status)) {
    throw new Error(`Invalid order transition ${row.status} -> ${options.status}`);
  }

  // Fulfillment claims must be backed by the manual supplier workflow, not
  // merely by an administrator choosing a plausible-looking status. Evaluate
  // payment, refund-resolution and supplier evidence inside the write
  // transaction so a concurrent webhook/admin update cannot slip between the
  // validation read and the committed lifecycle claim.
  db.exec("BEGIN IMMEDIATE");
  try {
    // Revalidate inside the write transaction: SQLite serializes writers, but
    // the first read above could otherwise be stale for concurrent admin clicks.
    const current = db
      .prepare("SELECT status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as { status: OrderStatus; payment_status: string } | undefined;
    if (!current) throw new Error("Order not found");
    if (!allowedTransitions[current.status].includes(options.status)) {
      throw new Error(`Invalid order transition ${current.status} -> ${options.status}`);
    }
    if (["confirmed", "processing", "purchased_from_supplier", "shipped", "delivered"].includes(options.status)) {
      const eligibility = fulfillmentPaymentEligibility(db, options.orderId, current.payment_status);
      if (!eligibility.eligible) throw new Error(eligibility.reason ?? "Fulfillment payment eligibility failed");
    }

    const cancelledItemIds = resolvedCancelledOrderItemIds(db, options.orderId, current.payment_status);
    const cancelledItemClause = cancelledItemIds.length > 0
      ? ` AND (order_item_id IS NULL OR order_item_id NOT IN (${cancelledItemIds.join(",")}))`
      : "";
    const supplierProof = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN admin_approved = 1
                      AND supplier_order_number IS NOT NULL AND trim(supplier_order_number) != ''
                      AND purchased_at IS NOT NULL
                      AND status IN ('purchased','shipped_by_supplier','delivered') THEN 1 ELSE 0 END) AS purchased,
                SUM(CASE WHEN status IN ('shipped_by_supplier','delivered') THEN 1 ELSE 0 END) AS supplier_shipped,
                SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS supplier_delivered
         FROM shop_supplier_orders WHERE order_id = ?${cancelledItemClause}`,
      )
      .get(options.orderId) as { total: number; purchased: number | null; supplier_shipped: number | null; supplier_delivered: number | null };
    const everySupplierPurchaseRecorded = Number(supplierProof.total) > 0 &&
      Number(supplierProof.purchased ?? 0) === Number(supplierProof.total);
    if (options.status === "purchased_from_supplier" && !everySupplierPurchaseRecorded) {
      throw new Error(
        "Cannot claim purchase from supplier until every supplier checklist row is admin-approved, has a supplier order number, purchase timestamp and purchased/shipped supplier status",
      );
    }
    if (["shipped", "delivered"].includes(options.status) && !everySupplierPurchaseRecorded) {
      throw new Error("Shipment progression requires complete recorded supplier purchase evidence first");
    }
    if (
      ["shipped", "delivered"].includes(options.status) &&
      Number(supplierProof.supplier_shipped ?? 0) !== Number(supplierProof.total)
    ) {
      throw new Error("Every supplier purchase row must be marked shipped_by_supplier or delivered before the customer order can claim shipment");
    }
    if (options.status === "delivered" && Number(supplierProof.supplier_delivered ?? 0) !== Number(supplierProof.total)) {
      throw new Error("Every supplier purchase row must be marked delivered before the customer order can claim delivery");
    }
    if (["shipped", "delivered"].includes(options.status)) {
      const shipmentProof = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN tracking_number != '' THEN 1 ELSE 0 END) AS tracked,
                  SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered
           FROM shop_shipments WHERE order_id = ?`,
        )
        .get(options.orderId) as { total: number; tracked: number | null; delivered: number | null };
      if (Number(shipmentProof.total) === 0 || Number(shipmentProof.tracked ?? 0) !== Number(shipmentProof.total)) {
        throw new Error("Cannot claim shipment until every customer parcel/shipment entry contains a tracking number");
      }
      if (options.status === "delivered" && Number(shipmentProof.delivered ?? 0) !== Number(shipmentProof.total)) {
        throw new Error("Cannot claim delivery until every tracked parcel/shipment is marked delivered");
      }
    }

    if (options.status === "cancelled") {
      releaseOrderStockReservations(db, options.orderId);
    }

    db.prepare(
      `UPDATE shop_orders SET status = ?, updated_at = datetime('now'),
       paid_at = CASE WHEN ? = 'paid' AND paid_at IS NULL THEN datetime('now') ELSE paid_at END,
       cancelled_at = CASE WHEN ? = 'cancelled' THEN datetime('now') ELSE cancelled_at END
       WHERE id = ?`,
    ).run(options.status, options.status, options.status, options.orderId);
    const eventResult = db
      .prepare(
        `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
         VALUES (?, ?, ?, 'admin', ?)`,
      )
      .run(options.orderId, options.status, options.note ?? "", options.actor.id);
    queueOrderStatusUpdateForOrder({
      db,
      orderId: options.orderId,
      status: options.status,
      note: options.note,
      eventId: eventResult.lastInsertRowid,
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}


/**
 * Safe cancellation boundary used by the admin API. It expires/cancels any open
 * hosted provider checkout before changing order state, and refuses paid orders
 * while money remains captured. Direct internal transition calls also enforce
 * the same invariants synchronously; this async wrapper exists because provider
 * cancellation is necessarily a network operation.
 */
export async function cancelOrderWithPaymentCleanup(options: {
  orderId: number;
  note?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): Promise<void> {
  const db = options.db ?? getDb();
  const order = db
    .prepare("SELECT status, payment_status FROM shop_orders WHERE id = ?")
    .get(options.orderId) as { status: string; payment_status: string } | undefined;
  if (!order) throw new Error("Order not found");
  if (!["pending", "awaiting_payment"].includes(order.status)) {
    throw new Error("Only unpaid pending/awaiting-payment orders can be cancelled through this safe checkout-cleanup path");
  }
  if (["paid", "partially_refunded", "chargeback"].includes(order.payment_status)) {
    throw new Error(
      "A paid order cannot be cancelled while the customer remains charged. Initiate/refund through the payment provider and wait for verified refund reconciliation.",
    );
  }

  const attempts = db
    .prepare(
      `SELECT id, provider, status, provider_checkout_id FROM shop_payments
       WHERE order_id = ? AND status IN ('pending','created') ORDER BY id DESC`,
    )
    .all(options.orderId) as Array<{ id: number; provider: string; status: string; provider_checkout_id: string | null }>;
  const provider = getPaymentProvider();
  for (const attempt of attempts) {
    if (attempt.provider_checkout_id) {
      if (!provider.isEnabled() || provider.name !== attempt.provider) {
        throw new Error("Open hosted checkout cannot be cancelled because the originating payment provider is not enabled; reconcile it before cancelling the order");
      }
      await provider.cancelOrExpire(attempt.provider_checkout_id);
    }
    db.prepare("UPDATE shop_payments SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(attempt.id);
  }
  if (attempts.length > 0) {
    db.prepare(
      `UPDATE shop_orders SET payment_status = 'expired', updated_at = datetime('now')
       WHERE id = ? AND payment_status IN ('unpaid','pending','failed')`,
    ).run(options.orderId);
  }
  transitionOrderStatus({ ...options, status: "cancelled" });
}

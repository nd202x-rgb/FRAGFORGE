import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { auditAdminAction, getAdminFulfillmentOrder } from "./admin";
import { queueOrderTrackingEmail } from "./email";
import { consumeStockReservationForSupplierPurchase, fulfillmentPaymentEligibility, resolvedCancelledOrderItemIds } from "./orders";
import { assertCustomerSafeNote } from "./privacy";
import type { OrderStatus, PaymentStatus } from "./types";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

export interface AdminOrderSummaryDTO {
  orderId: number;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  customerEmail: string;
  countryCode: string;
  totalMinor: number;
  currency: string;
  itemCount: number;
  createdAt: string;
  paidAt: string | null;
}

export function listAdminOrders(
  actor: AuthUser,
  options: { status?: OrderStatus; query?: string; limit?: number } = {},
  db: DatabaseSync = getDb(),
): AdminOrderSummaryDTO[] {
  assertAdmin(actor);
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 250);
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (options.status) {
    clauses.push("o.status = ?");
    params.push(options.status);
  }
  if (options.query?.trim()) {
    clauses.push("(o.order_number LIKE ? OR o.customer_email LIKE ? OR o.customer_name LIKE ?)");
    const like = `%${options.query.trim()}%`;
    params.push(like, like, like);
  }
  return db
    .prepare(
      `SELECT o.id AS orderId, o.order_number AS orderNumber, o.status, o.payment_status AS paymentStatus,
              o.customer_name AS customerName, o.customer_email AS customerEmail, o.country_code AS countryCode,
              o.total_minor AS totalMinor, o.currency, COALESCE(SUM(i.quantity), 0) AS itemCount,
              o.created_at AS createdAt, o.paid_at AS paidAt
       FROM shop_orders o
       LEFT JOIN shop_order_items i ON i.order_id = o.id
       ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
       GROUP BY o.id
       ORDER BY o.id DESC LIMIT ?`,
    )
    .all(...params, limit) as unknown as AdminOrderSummaryDTO[];
}

function resolveOrderId(identifier: string | number, db: DatabaseSync): number {
  if (typeof identifier === "number" && Number.isSafeInteger(identifier) && identifier > 0) return identifier;
  const raw = String(identifier).trim();
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  if (!/^FF-\d{8}-[A-F0-9]{8}$/i.test(raw)) throw new Error("Invalid order identifier");
  const row = db.prepare("SELECT id FROM shop_orders WHERE order_number = ?").get(raw.toUpperCase()) as
    | { id: number }
    | undefined;
  if (!row) throw new Error("Order not found");
  return row.id;
}

/** PRIVATE admin-only order detail. Never expose through /api/shop or customer pages. */
export interface AdminOrderDetailDTO {
  orderId: number;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  customerEmail: string;
  shippingAddress: ReturnType<typeof getAdminFulfillmentOrder> extends infer T
    ? T extends { shippingAddress: infer A }
      ? A
      : never
    : never;
  currency: string;
  subtotalMinor: number;
  shippingMinor: number;
  taxMinor: number;
  totalMinor: number;
  countryCode: string;
  importDutyNotice: string;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  items: Array<{
    orderItemId: number;
    productSlug: string;
    productTitle: string;
    variantName: string | null;
    sku: string | null;
    quantity: number;
    publicUnitPriceMinor: number;
    publicLineTotalMinor: number;
  }>;
  payments: Array<{
    paymentId: number;
    provider: string;
    status: string;
    amountMinor: number;
    currency: string;
    providerCheckoutId: string | null;
    providerPaymentId: string | null;
    checkoutUrl: string | null;
    liveMode: boolean;
    reconciliationState: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>;
  supplierOrders: Array<{
    supplierOrderId: number;
    orderItemId: number | null;
    supplierId: number | null;
    supplierName: string | null;
    supplierProductUrl: string;
    supplierOrderNumber: string | null;
    purchaseCostMinor: number | null;
    supplierShippingCostMinor: number | null;
    supplierCurrency: string | null;
    status: string;
    adminApproved: boolean;
    purchasedAt: string | null;
    trackingNumber: string | null;
    carrier: string | null;
    notes: string;
  }>;
  shipments: Array<{
    shipmentId: number;
    orderItemId: number | null;
    supplierOrderId: number | null;
    carrier: string;
    trackingNumber: string;
    status: string;
    shippedAt: string | null;
    deliveredAt: string | null;
    publicNote: string;
    privateNote: string;
  }>;
  statusEvents: Array<{
    status: OrderStatus;
    note: string;
    actorType: string;
    actorUserId: number | null;
    createdAt: string;
  }>;
  refundResolutions: Array<{
    resolutionId: number;
    refundedMinorCovered: number;
    resolutionType: "continue_fulfillment" | "cancel_items";
    cancelledItemIds: number[];
    reason: string;
    note: string;
    actorUserId: number | null;
    createdAt: string;
  }>;
}

export function getAdminOrderDetail(
  identifier: string | number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminOrderDetailDTO | null {
  assertAdmin(actor);
  const orderId = resolveOrderId(identifier, db);
  const fulfillment = getAdminFulfillmentOrder(orderId, actor, db);
  if (!fulfillment) return null;
  const order = db
    .prepare(
      `SELECT currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code,
              import_duty_notice, created_at, paid_at, cancelled_at
       FROM shop_orders WHERE id = ?`,
    )
    .get(orderId) as
    | {
        currency: string;
        subtotal_minor: number;
        shipping_minor: number;
        tax_minor: number;
        total_minor: number;
        country_code: string;
        import_duty_notice: string;
        created_at: string;
        paid_at: string | null;
        cancelled_at: string | null;
      }
    | undefined;
  if (!order) return null;

  const items = db
    .prepare(
      `SELECT id AS orderItemId, product_slug AS productSlug, product_title AS productTitle,
              variant_name AS variantName, sku, quantity, unit_price_minor AS publicUnitPriceMinor,
              line_total_minor AS publicLineTotalMinor
       FROM shop_order_items WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(orderId) as unknown as AdminOrderDetailDTO["items"];
  const payments = db
    .prepare(
      `SELECT id AS paymentId, provider, status, amount_minor AS amountMinor, currency,
              provider_checkout_id AS providerCheckoutId, provider_payment_id AS providerPaymentId,
              checkout_url AS checkoutUrl, live_mode AS liveMode, reconciliation_state AS reconciliationState, expires_at AS expiresAt, created_at AS createdAt
       FROM shop_payments WHERE order_id = ? ORDER BY id DESC`,
    )
    .all(orderId) as unknown as Array<Omit<AdminOrderDetailDTO["payments"][number], "liveMode"> & { liveMode: number }>;
  const supplierOrders = db
    .prepare(
      `SELECT so.id AS supplierOrderId, so.order_item_id AS orderItemId, so.supplier_id AS supplierId,
              s.name AS supplierName, so.supplier_product_url AS supplierProductUrl,
              so.supplier_order_number AS supplierOrderNumber, so.purchase_cost_minor AS purchaseCostMinor,
              so.shipping_cost_minor AS supplierShippingCostMinor, so.currency AS supplierCurrency,
              so.status, so.admin_approved AS adminApproved, so.purchased_at AS purchasedAt,
              so.tracking_number AS trackingNumber, so.carrier, so.notes
       FROM shop_supplier_orders so
       LEFT JOIN shop_suppliers s ON s.id = so.supplier_id
       WHERE so.order_id = ? ORDER BY so.id ASC`,
    )
    .all(orderId) as unknown as Array<Omit<AdminOrderDetailDTO["supplierOrders"][number], "adminApproved"> & { adminApproved: number }>;
  const shipments = db
    .prepare(
      `SELECT id AS shipmentId, order_item_id AS orderItemId, supplier_order_id AS supplierOrderId,
              carrier, tracking_number AS trackingNumber, status, shipped_at AS shippedAt,
              delivered_at AS deliveredAt, public_note AS publicNote, private_note AS privateNote
       FROM shop_shipments WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(orderId) as unknown as AdminOrderDetailDTO["shipments"];
  const statusEvents = db
    .prepare(
      `SELECT status, note, actor_type AS actorType, actor_user_id AS actorUserId, created_at AS createdAt
       FROM shop_order_status_events WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(orderId) as unknown as AdminOrderDetailDTO["statusEvents"];
  const refundResolutionRows = db
    .prepare(
      `SELECT id AS resolutionId, refunded_minor_covered AS refundedMinorCovered,
              resolution_type AS resolutionType, cancelled_item_ids_json AS cancelledItemIdsJson,
              reason, note, actor_user_id AS actorUserId, created_at AS createdAt
       FROM shop_order_refund_resolutions WHERE order_id = ? ORDER BY id DESC`,
    )
    .all(orderId) as unknown as Array<Omit<AdminOrderDetailDTO["refundResolutions"][number], "cancelledItemIds"> & { cancelledItemIdsJson: string }>;
  const refundResolutions = refundResolutionRows.map((row) => {
    let cancelledItemIds: number[] = [];
    try {
      const parsed = JSON.parse(row.cancelledItemIdsJson) as unknown;
      if (Array.isArray(parsed)) cancelledItemIds = parsed.filter((value): value is number => Number.isSafeInteger(value) && value > 0);
    } catch {
      cancelledItemIds = [];
    }
    return {
      resolutionId: row.resolutionId,
      refundedMinorCovered: row.refundedMinorCovered,
      resolutionType: row.resolutionType,
      cancelledItemIds,
      reason: row.reason,
      note: row.note,
      actorUserId: row.actorUserId,
      createdAt: row.createdAt,
    };
  });

  return {
    orderId,
    orderNumber: fulfillment.orderNumber,
    status: fulfillment.status,
    paymentStatus: fulfillment.paymentStatus as PaymentStatus,
    customerName: fulfillment.customerName,
    customerEmail: fulfillment.customerEmail,
    shippingAddress: fulfillment.shippingAddress,
    currency: order.currency,
    subtotalMinor: order.subtotal_minor,
    shippingMinor: order.shipping_minor,
    taxMinor: order.tax_minor,
    totalMinor: order.total_minor,
    countryCode: order.country_code,
    importDutyNotice: order.import_duty_notice,
    createdAt: order.created_at,
    paidAt: order.paid_at,
    cancelledAt: order.cancelled_at,
    items,
    payments: payments.map((payment) => ({ ...payment, liveMode: Boolean(payment.liveMode) })),
    supplierOrders: supplierOrders.map((supplierOrder) => ({
      ...supplierOrder,
      adminApproved: Boolean(supplierOrder.adminApproved),
    })),
    shipments,
    statusEvents,
    refundResolutions,
  };
}

const supplierFulfillmentSchema = z.object({
  supplierOrderId: z.number().int().positive(),
  supplierOrderNumber: z.string().max(160).optional(),
  trackingNumber: z.string().max(160).optional(),
  carrier: z.string().max(120).optional(),
  status: z
    .enum(["not_purchased", "approved_for_purchase", "purchased", "shipped_by_supplier", "delivered", "cancelled", "problem"])
    .optional(),
  notes: z.string().max(2000).optional(),
  adminApproved: z.boolean().optional(),
});

/** Records manual supplier workflow facts only; this never auto-purchases or pays a supplier. */
function updateSupplierOrderFulfillmentInTransaction(
  input: z.input<typeof supplierFulfillmentSchema>,
  actor: AuthUser,
  db: DatabaseSync,
): void {
  assertAdmin(actor);
  const parsed = supplierFulfillmentSchema.parse(input);
  const current = db
    .prepare(
      `SELECT so.id, so.order_id, so.order_item_id, so.supplier_order_number, so.tracking_number, so.carrier, so.status,
              so.notes, so.admin_approved, so.purchased_at, o.payment_status
       FROM shop_supplier_orders so JOIN shop_orders o ON o.id = so.order_id WHERE so.id = ?`,
    )
    .get(parsed.supplierOrderId) as
    | {
        id: number;
        order_id: number;
        order_item_id: number | null;
        supplier_order_number: string | null;
        tracking_number: string | null;
        carrier: string | null;
        status: string;
        notes: string;
        admin_approved: number;
        purchased_at: string | null;
        payment_status: string;
      }
    | undefined;
  if (!current) throw new Error("Supplier order not found");
  const nextStatus = parsed.status ?? current.status;
  if (
    current.order_item_id &&
    resolvedCancelledOrderItemIds(db, current.order_id, current.payment_status).includes(current.order_item_id) &&
    ["approved_for_purchase", "purchased", "shipped_by_supplier", "delivered"].includes(nextStatus)
  ) {
    throw new Error("This item was explicitly cancelled/resolved in the partial-refund decision and cannot be supplier-fulfilled");
  }
  if (["approved_for_purchase", "purchased", "shipped_by_supplier", "delivered"].includes(nextStatus)) {
    const eligibility = fulfillmentPaymentEligibility(db, current.order_id, current.payment_status);
    if (!eligibility.eligible) throw new Error(eligibility.reason ?? "Supplier fulfillment payment eligibility failed");
  }
  const supplierOrderNumber = parsed.supplierOrderNumber ?? current.supplier_order_number;
  const trackingNumber = parsed.trackingNumber ?? current.tracking_number;
  const adminApproved = parsed.adminApproved === undefined ? Boolean(current.admin_approved) : parsed.adminApproved;
  if (["purchased", "shipped_by_supplier", "delivered"].includes(nextStatus) && !supplierOrderNumber) {
    throw new Error("Supplier order number is required when recording a manual supplier purchase or delivery progress");
  }
  if (["purchased", "shipped_by_supplier", "delivered"].includes(nextStatus) && !adminApproved) {
    throw new Error("Administrator purchase approval is required before recording supplier fulfillment progress");
  }
  if (["shipped_by_supplier", "delivered"].includes(nextStatus) && !trackingNumber) {
    throw new Error("A supplier tracking number is required before recording supplier shipment or delivery");
  }
  const consumesPurchaseReservation =
    current.order_item_id !== null &&
    current.purchased_at === null &&
    ["purchased", "shipped_by_supplier", "delivered"].includes(nextStatus);
  const result = db
    .prepare(
      `UPDATE shop_supplier_orders
       SET supplier_order_number = ?, tracking_number = ?, carrier = ?, status = ?, notes = ?, admin_approved = ?,
           purchased_by = CASE WHEN ? IN ('purchased','shipped_by_supplier','delivered') AND purchased_by IS NULL THEN ? ELSE purchased_by END,
           purchased_at = CASE WHEN ? IN ('purchased','shipped_by_supplier','delivered') AND purchased_at IS NULL THEN datetime('now') ELSE purchased_at END,
           updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(
      supplierOrderNumber,
      parsed.trackingNumber ?? current.tracking_number,
      parsed.carrier ?? current.carrier,
      nextStatus,
      parsed.notes ?? current.notes,
      parsed.adminApproved === undefined ? current.admin_approved : parsed.adminApproved ? 1 : 0,
      nextStatus,
      actor.id,
      nextStatus,
      parsed.supplierOrderId,
    );
  if (Number(result.changes) === 0) throw new Error("Supplier order not found");
  if (consumesPurchaseReservation && current.order_item_id !== null) {
    consumeStockReservationForSupplierPurchase(db, current.order_item_id);
  }
  auditAdminAction({
    actor,
    action: "supplier_fulfillment_updated",
    entityType: "shop_supplier_order",
    entityId: parsed.supplierOrderId,
    details: { status: nextStatus, supplierOrderNumber },
    db,
  });
}

/** Records manual supplier workflow facts only; this never auto-purchases or pays a supplier. */
export function updateSupplierOrderFulfillment(
  input: z.input<typeof supplierFulfillmentSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    updateSupplierOrderFulfillmentInTransaction(input, actor, db);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const shipmentSchema = z.object({
  shipmentId: z.number().int().positive().optional(),
  orderId: z.number().int().positive(),
  orderItemId: z.number().int().positive().nullable().optional(),
  supplierOrderId: z.number().int().positive().nullable().optional(),
  carrier: z.string().min(1).max(120),
  trackingNumber: z.string().min(3).max(160),
  status: z.enum(["pending", "in_transit", "out_for_delivery", "delivered", "exception", "returned"]).default("in_transit"),
  publicNote: z.string().max(1000).default(""),
  privateNote: z.string().max(2000).default(""),
});

export function upsertOrderShipment(
  input: z.input<typeof shipmentSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): { shipmentId: number } {
  assertAdmin(actor);
  const parsed = shipmentSchema.parse(input);
  assertCustomerSafeNote(parsed.publicNote, "Public shipment note");
  const order = db
    .prepare("SELECT id, payment_status FROM shop_orders WHERE id = ?")
    .get(parsed.orderId) as { id: number; payment_status: string } | undefined;
  if (!order) throw new Error("Order not found");
  const trackingEligibility = fulfillmentPaymentEligibility(db, order.id, order.payment_status);
  if (!trackingEligibility.eligible) {
    throw new Error(trackingEligibility.reason ?? "Customer tracking cannot be published before verified net payment");
  }
  if (parsed.supplierOrderId) {
    const supplierOrder = db
      .prepare("SELECT id FROM shop_supplier_orders WHERE id = ? AND order_id = ?")
      .get(parsed.supplierOrderId, parsed.orderId);
    if (!supplierOrder) throw new Error("Supplier order does not belong to this order");
  }
  if (parsed.orderItemId) {
    const item = db
      .prepare("SELECT id FROM shop_order_items WHERE id = ? AND order_id = ?")
      .get(parsed.orderItemId, parsed.orderId);
    if (!item) throw new Error("Order item does not belong to this order");
    if (resolvedCancelledOrderItemIds(db, order.id, order.payment_status).includes(parsed.orderItemId)) {
      throw new Error("Customer tracking cannot be published for an item explicitly cancelled/resolved after partial refund");
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    let shipmentId: number;
    if (parsed.shipmentId) {
      const existingShipment = db
        .prepare("SELECT order_id FROM shop_shipments WHERE id = ?")
        .get(parsed.shipmentId) as { order_id: number } | undefined;
      if (!existingShipment || existingShipment.order_id !== parsed.orderId) {
        throw new Error("Shipment does not belong to this order");
      }
      const result = db
        .prepare(
          `UPDATE shop_shipments
           SET order_item_id = ?, supplier_order_id = ?, carrier = ?, tracking_number = ?, status = ?,
               shipped_at = CASE WHEN ? IN ('in_transit','out_for_delivery','delivered') AND shipped_at IS NULL THEN datetime('now') ELSE shipped_at END,
               delivered_at = CASE WHEN ? = 'delivered' THEN datetime('now') ELSE delivered_at END,
               public_note = ?, private_note = ?, updated_at = datetime('now')
           WHERE id = ? AND order_id = ?`,
        )
        .run(
          parsed.orderItemId ?? null,
          parsed.supplierOrderId ?? null,
          parsed.carrier,
          parsed.trackingNumber,
          parsed.status,
          parsed.status,
          parsed.status,
          parsed.publicNote,
          parsed.privateNote,
          parsed.shipmentId,
          parsed.orderId,
        );
      if (Number(result.changes) === 0) throw new Error("Shipment not found for this order");
      shipmentId = parsed.shipmentId;
    } else {
      const result = db
        .prepare(
          `INSERT INTO shop_shipments (
            order_id, order_item_id, supplier_order_id, carrier, tracking_number, status,
            shipped_at, delivered_at, public_note, private_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          parsed.orderId,
          parsed.orderItemId ?? null,
          parsed.supplierOrderId ?? null,
          parsed.carrier,
          parsed.trackingNumber,
          parsed.status,
          ["in_transit", "out_for_delivery", "delivered"].includes(parsed.status) ? new Date().toISOString() : null,
          parsed.status === "delivered" ? new Date().toISOString() : null,
          parsed.publicNote,
          parsed.privateNote,
        );
      shipmentId = Number(result.lastInsertRowid);
    }
    queueOrderTrackingEmail({
      db,
      orderId: parsed.orderId,
      shipmentId,
      trackingNumber: parsed.trackingNumber,
      carrier: parsed.carrier,
      shipmentStatus: parsed.status,
    });
    auditAdminAction({
      actor,
      action: parsed.shipmentId ? "shipment_tracking_updated" : "shipment_tracking_created",
      entityType: "shop_shipment",
      entityId: shipmentId,
      details: { carrier: parsed.carrier, trackingNumber: parsed.trackingNumber, status: parsed.status },
      db,
    });
    db.exec("COMMIT");
    return { shipmentId };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

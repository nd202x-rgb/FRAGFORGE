import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { decryptJsonFromStorage } from "./pii";
import type { OrderStatus, ProductStatus } from "./types";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

export function auditAdminAction(options: {
  actor: AuthUser;
  action: string;
  entityType: string;
  entityId: string | number;
  details?: Record<string, unknown>;
  ipHash?: string;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  assertAdmin(options.actor);
  db.prepare(
    `INSERT INTO shop_admin_audit_log (actor_user_id, action, entity_type, entity_id, details_json, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    options.actor.id,
    options.action,
    options.entityType,
    String(options.entityId),
    JSON.stringify(options.details ?? {}),
    options.ipHash ?? null,
  );
}

export interface ApprovalQueueRow {
  productId: number;
  slug: string;
  title: string;
  status: ProductStatus;
  contentRightsStatus: string;
  authenticityStatus: string;
  verifiedAt: string | null;
  createdAt: string;
}

export function listProductApprovalQueue(actor: AuthUser, db: DatabaseSync = getDb()): ApprovalQueueRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT id AS productId, slug, title, status, content_rights_status AS contentRightsStatus,
              authenticity_status AS authenticityStatus, verified_at AS verifiedAt, created_at AS createdAt
       FROM shop_products
       WHERE status IN ('pending_approval','approved','rejected') OR content_rights_status = 'unverified'
          OR authenticity_status = 'unverified'
       ORDER BY created_at ASC, id ASC`,
    )
    .all() as unknown as ApprovalQueueRow[];
  // node:sqlite rows use null prototypes. Next.js cannot serialize those into
  // Client Components, so materialize plain objects at the server DAL boundary.
  return rows.map((row) => ({ ...row }));
}

/** PRIVATE admin-only fulfillment projection. Never return this from public APIs. */
export interface AdminFulfillmentOrder {
  orderId: number;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: string;
  customerName: string;
  customerEmail: string;
  shippingAddress: {
    fullName: string;
    line1: string;
    line2: string;
    city: string;
    region: string;
    postalCode: string;
    countryCode: string;
    phone: string;
  } | null;
  items: Array<{
    orderItemId: number;
    productTitle: string;
    variantName: string | null;
    quantity: number;
    publicUnitPriceMinor: number;
    supplierProductUrl: string | null;
    supplierPurchaseCostMinor: number | null;
    supplierShippingCostMinor: number | null;
    supplierCurrency: string | null;
    supplierOrderNumber: string | null;
    supplierStatus: string | null;
    trackingNumber: string | null;
    carrier: string | null;
  }>;
}

export function getAdminFulfillmentOrder(
  orderId: number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminFulfillmentOrder | null {
  assertAdmin(actor);
  const order = db
    .prepare(
      `SELECT id, order_number, status, payment_status, customer_name, customer_email
       FROM shop_orders WHERE id = ?`,
    )
    .get(orderId) as
    | {
        id: number;
        order_number: string;
        status: OrderStatus;
        payment_status: string;
        customer_name: string;
        customer_email: string;
      }
    | undefined;
  if (!order) return null;

  const address = db
    .prepare(
      `SELECT full_name, line1, line2, city, region, postal_code, country_code, phone, encrypted_payload
       FROM shop_order_addresses WHERE order_id = ? AND address_type = 'shipping'`,
    )
    .get(orderId) as
    | {
        full_name: string;
        line1: string;
        line2: string;
        city: string;
        region: string;
        postal_code: string;
        country_code: string;
        phone: string;
        encrypted_payload: string | null;
      }
    | undefined;
  const decryptedAddress = address?.encrypted_payload
    ? decryptJsonFromStorage<{
        fullName: string;
        line1: string;
        line2?: string;
        city: string;
        region?: string;
        postalCode?: string;
        countryCode: string;
        phone?: string;
      }>(address.encrypted_payload)
    : null;

  const items = db
    .prepare(
      `SELECT i.id AS orderItemId, i.product_title AS productTitle, i.variant_name AS variantName,
              i.quantity, i.unit_price_minor AS publicUnitPriceMinor,
              so.supplier_product_url AS supplierProductUrl, so.purchase_cost_minor AS supplierPurchaseCostMinor,
              so.shipping_cost_minor AS supplierShippingCostMinor, so.currency AS supplierCurrency,
              so.supplier_order_number AS supplierOrderNumber, so.status AS supplierStatus,
              so.tracking_number AS trackingNumber, so.carrier
       FROM shop_order_items i
       LEFT JOIN shop_supplier_orders so ON so.order_item_id = i.id
       WHERE i.order_id = ? ORDER BY i.id ASC`,
    )
    .all(orderId) as unknown as AdminFulfillmentOrder["items"];

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status,
    paymentStatus: order.payment_status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    shippingAddress: address
      ? decryptedAddress
        ? {
            fullName: decryptedAddress.fullName,
            line1: decryptedAddress.line1,
            line2: decryptedAddress.line2 ?? "",
            city: decryptedAddress.city,
            region: decryptedAddress.region ?? "",
            postalCode: decryptedAddress.postalCode ?? "",
            countryCode: decryptedAddress.countryCode,
            phone: decryptedAddress.phone ?? "",
          }
        : {
            fullName: address.full_name,
            line1: address.line1,
            line2: address.line2,
            city: address.city,
            region: address.region,
            postalCode: address.postal_code,
            countryCode: address.country_code,
            phone: address.phone,
          }
      : null,
    items,
  };
}

const supplierPurchaseSchema = z.object({
  supplierOrderId: z.number().int().positive(),
  supplierOrderNumber: z.string().min(1).max(160),
  trackingNumber: z.string().max(160).default(""),
  carrier: z.string().max(120).default(""),
  notes: z.string().max(2000).default(""),
});

/** Records a manual administrator supplier purchase; never auto-purchases anything. */
export function recordManualSupplierPurchase(
  input: z.input<typeof supplierPurchaseSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const parsed = supplierPurchaseSchema.parse(input);
  const supplierOrder = db
    .prepare(
      `SELECT o.payment_status FROM shop_supplier_orders so
       JOIN shop_orders o ON o.id = so.order_id WHERE so.id = ?`,
    )
    .get(parsed.supplierOrderId) as { payment_status: string } | undefined;
  if (!supplierOrder) throw new Error("Supplier order not found");
  if (supplierOrder.payment_status !== "paid") {
    throw new Error("Supplier purchase is blocked until the customer payment is provider-verified as paid");
  }
  const result = db
    .prepare(
      `UPDATE shop_supplier_orders
       SET status = 'purchased', supplier_order_number = ?, tracking_number = ?, carrier = ?,
           notes = ?, admin_approved = 1, purchased_by = ?, purchased_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(
      parsed.supplierOrderNumber,
      parsed.trackingNumber,
      parsed.carrier,
      parsed.notes,
      actor.id,
      parsed.supplierOrderId,
    );
  if (Number(result.changes) === 0) throw new Error("Supplier order not found");
  auditAdminAction({
    actor,
    action: "manual_supplier_purchase_recorded",
    entityType: "shop_supplier_order",
    entityId: parsed.supplierOrderId,
    details: { supplierOrderNumber: parsed.supplierOrderNumber },
    db,
  });
}

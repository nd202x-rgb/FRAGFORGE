import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { decryptJsonFromStorage, encryptJsonForStorage } from "./pii";

export interface OrderEmailProductLine {
  name: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface OrderEmailFacts {
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerCountry: string;
  shippingAddressLines: string[];
  products: OrderEmailProductLine[];
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  currency: string;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
}

function formatMoney(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

function adminOrderUrl(orderNumber: string): string {
  const base = process.env.APP_BASE_URL?.replace(/\/$/, "");
  const path = `/admin/orders/${encodeURIComponent(orderNumber)}`;
  return base ? `${base}${path}` : `${path} (set APP_BASE_URL for an absolute link)`;
}

function configuredAdminOrderEmail(): string | null {
  return process.env.ADMIN_ORDER_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || null;
}

export function buildAdminOrderEmail(facts: OrderEmailFacts): { subject: string; body: string } {
  // Deliberately contains customer selling prices only. Supplier cost/profit/margin are forbidden here.
  const lines = facts.products
    .map(
      (product) =>
        `- ${product.name} × ${product.quantity} — ${formatMoney(product.unitPriceMinor, facts.currency)} each`,
    )
    .join("\n");
  return {
    subject: `NEW CUSTOMER ORDER - ${facts.orderNumber}`,
    body: `NEW ORDER RECEIVED

Order number: ${facts.orderNumber}
Customer name: ${facts.customerName}
Customer email: ${facts.customerEmail}
Customer country: ${facts.customerCountry}
Customer shipping address:
${facts.shippingAddressLines.join("\n")}

Products:
${lines}

Subtotal: ${formatMoney(facts.subtotalMinor, facts.currency)}
Shipping: ${formatMoney(facts.shippingMinor, facts.currency)}
Total: ${formatMoney(facts.totalMinor, facts.currency)}
Payment status: ${facts.paymentStatus}
Order status: ${facts.orderStatus}

Date: ${facts.createdAt}
Admin dashboard link: ${adminOrderUrl(facts.orderNumber)}`,
  };
}

export function buildCustomerOrderEmail(facts: OrderEmailFacts): { subject: string; body: string } {
  const lines = facts.products
    .map(
      (product) =>
        `- ${product.name} × ${product.quantity} — ${formatMoney(product.unitPriceMinor, facts.currency)} each`,
    )
    .join("\n");
  return {
    subject: `Order confirmation - ${facts.orderNumber}`,
    body: `Thank you for your order.

Order number: ${facts.orderNumber}

Products:
${lines}

Subtotal: ${formatMoney(facts.subtotalMinor, facts.currency)}
Shipping: ${formatMoney(facts.shippingMinor, facts.currency)}
Total: ${formatMoney(facts.totalMinor, facts.currency)}
Payment status: ${facts.paymentStatus}
Order status: ${facts.orderStatus}

We will update you when your order is confirmed and when tracking is available. Import duties or taxes may be charged by your destination country and are not included unless explicitly stated.`,
  };
}

export function buildCustomerOrderStatusEmail(options: {
  facts: OrderEmailFacts;
  status: string;
  note?: string;
  trackingLines?: string[];
}): { subject: string; body: string } {
  const tracking = options.trackingLines?.length
    ? `\n\nTracking:\n${options.trackingLines.map((line) => `- ${line}`).join("\n")}`
    : "";
  return {
    subject: `Order update - ${options.facts.orderNumber}`,
    body: `Your FragForge Collectibles order has been updated.

Order number: ${options.facts.orderNumber}
Order status: ${options.status}
Payment status: ${options.facts.paymentStatus}
${options.note ? `Update: ${options.note}\n` : ""}${tracking}
Order total: ${formatMoney(options.facts.totalMinor, options.facts.currency)}

You can sign in and view this order in your FragForge order history. Import duties or taxes may be charged by your destination country and are not included unless explicitly stated.`,
  };
}

function factsForOrder(db: DatabaseSync, orderId: number): OrderEmailFacts {
  const order = db
    .prepare(
      `SELECT id, order_number, customer_email, customer_name, status, payment_status, currency,
              subtotal_minor, shipping_minor, total_minor, country_code, created_at
       FROM shop_orders WHERE id = ?`,
    )
    .get(orderId) as
    | {
        order_number: string;
        customer_email: string;
        customer_name: string;
        status: string;
        payment_status: string;
        currency: string;
        subtotal_minor: number;
        shipping_minor: number;
        total_minor: number;
        country_code: string;
        created_at: string;
      }
    | undefined;
  if (!order) throw new Error("Order not found for email notification");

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
  const decrypted = address?.encrypted_payload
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
  const shippingAddressLines = address
    ? decrypted
      ? [
          decrypted.fullName,
          decrypted.line1,
          decrypted.line2 ?? "",
          `${decrypted.city}${decrypted.region ? `, ${decrypted.region}` : ""} ${decrypted.postalCode ?? ""}`.trim(),
          decrypted.countryCode,
          decrypted.phone ?? "",
        ].filter(Boolean)
      : [
          address.full_name,
          address.line1,
          address.line2,
          `${address.city}${address.region ? `, ${address.region}` : ""} ${address.postal_code}`.trim(),
          address.country_code,
          address.phone,
        ].filter(Boolean)
    : [];

  const products = db
    .prepare(
      `SELECT product_title, variant_name, quantity, unit_price_minor FROM shop_order_items
       WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(orderId) as Array<{
    product_title: string;
    variant_name: string | null;
    quantity: number;
    unit_price_minor: number;
  }>;

  return {
    orderNumber: order.order_number,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    customerCountry: order.country_code,
    shippingAddressLines,
    products: products.map((product) => ({
      name: product.variant_name ? `${product.product_title} — ${product.variant_name}` : product.product_title,
      quantity: product.quantity,
      unitPriceMinor: product.unit_price_minor,
    })),
    subtotalMinor: order.subtotal_minor,
    shippingMinor: order.shipping_minor,
    totalMinor: order.total_minor,
    currency: order.currency,
    paymentStatus: order.payment_status,
    orderStatus: order.status,
    createdAt: order.created_at,
  };
}

function trackingLinesForOrder(db: DatabaseSync, orderId: number): string[] {
  const rows = db
    .prepare(
      `SELECT carrier, tracking_number, status FROM shop_shipments
       WHERE order_id = ? AND tracking_number != '' ORDER BY id ASC`,
    )
    .all(orderId) as Array<{ carrier: string; tracking_number: string; status: string }>;
  return rows.map((row) => `${row.carrier || "Carrier"}: ${row.tracking_number} (${row.status.replaceAll("_", " ")})`);
}

/**
 * Queue a deduplicated customer order-status email from private server-side
 * facts. It contains no supplier economics and is normally invoked in the same
 * transaction as the status event it describes.
 */
export function queueOrderStatusUpdateForOrder(options: {
  db: DatabaseSync;
  orderId: number;
  status: string;
  note?: string;
  eventId: number | bigint | string;
}): void {
  const facts = factsForOrder(options.db, options.orderId);
  const email = buildCustomerOrderStatusEmail({
    facts,
    status: options.status.replaceAll("_", " "),
    note: options.note,
    trackingLines: trackingLinesForOrder(options.db, options.orderId),
  });
  options.db
    .prepare(
      `INSERT OR IGNORE INTO shop_email_outbox (
        order_id, email_type, recipient, subject, body_text, idempotency_key, status, error
      ) VALUES (?, 'customer_order_status_update', ?, ?, ?, ?, 'queued', NULL)`,
    )
    .run(
      options.orderId,
      facts.customerEmail,
      email.subject,
      bodyForStorage(email.body),
      `order:${facts.orderNumber}:status:${options.status}:${String(options.eventId)}`,
    );
}

/** Queue a deduplicated tracking correction/update email for an authorized customer. */
export function queueOrderTrackingEmail(options: {
  db: DatabaseSync;
  orderId: number;
  shipmentId: number;
  trackingNumber: string;
  carrier: string;
  shipmentStatus: string;
}): void {
  const facts = factsForOrder(options.db, options.orderId);
  const email = buildCustomerOrderStatusEmail({
    facts,
    status: "tracking update",
    note: "Tracking information is now available for your shipment.",
    trackingLines: [`${options.carrier || "Carrier"}: ${options.trackingNumber} (${options.shipmentStatus.replaceAll("_", " ")})`],
  });
  const fingerprint = createHash("sha256")
    .update(`${options.shipmentId}:${options.trackingNumber}:${options.carrier}:${options.shipmentStatus}`)
    .digest("hex")
    .slice(0, 24);
  options.db
    .prepare(
      `INSERT OR IGNORE INTO shop_email_outbox (
        order_id, email_type, recipient, subject, body_text, idempotency_key, status, error
      ) VALUES (?, 'customer_tracking_update', ?, ?, ?, ?, 'queued', NULL)`,
    ).run(
      options.orderId,
      facts.customerEmail,
      email.subject,
      bodyForStorage(email.body),
      `order:${facts.orderNumber}:tracking:${options.shipmentId}:${fingerprint}`,
    );
}

export interface AdminEmailOutboxRowDTO {
  id: number;
  orderId: number | null;
  orderNumber: string | null;
  emailType: string;
  recipient: string;
  subject: string;
  status: string;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
  attempts: number;
  nextRetryAt: string | null;
  createdAt: string;
  sentAt: string | null;
}

/** Admin list projection intentionally omits bodies because they contain customer PII. */
export function listEmailOutbox(actor: AuthUser, limit = 100, db: DatabaseSync = getDb()): AdminEmailOutboxRowDTO[] {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
  return db
    .prepare(
      `SELECT e.id, e.order_id AS orderId, o.order_number AS orderNumber, e.email_type AS emailType,
              e.recipient, e.subject, e.status, e.provider, e.provider_message_id AS providerMessageId,
              e.error, e.attempts, e.next_retry_at AS nextRetryAt, e.created_at AS createdAt, e.sent_at AS sentAt
       FROM shop_email_outbox e
       LEFT JOIN shop_orders o ON o.id = e.order_id
       ORDER BY e.id DESC LIMIT ?`,
    )
    .all(Math.min(Math.max(limit, 1), 250)) as unknown as AdminEmailOutboxRowDTO[];
}

function bodyForStorage(body: string): string {
  return encryptJsonForStorage({ body })?.ciphertext ?? body;
}

function bodyFromStorage(stored: string): string {
  if (!stored.startsWith("v1.")) return stored;
  return decryptJsonFromStorage<{ body: string }>(stored).body;
}

/**
 * Insert exactly-once outbox rows. This function is designed to run inside the
 * order transaction; unique idempotency keys prevent duplicate notifications.
 */
export function queueOrderEmails(db: DatabaseSync, orderId: number, facts: OrderEmailFacts): void {
  const adminRecipient = configuredAdminOrderEmail();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO shop_email_outbox (
      order_id, email_type, recipient, subject, body_text, idempotency_key, status, error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const admin = buildAdminOrderEmail(facts);
  insert.run(
    orderId,
    "admin_order_notification",
    adminRecipient || "missing-admin-order-email@invalid.local",
    admin.subject,
    bodyForStorage(admin.body),
    `order:${facts.orderNumber}:admin`,
    adminRecipient ? "queued" : "disabled",
    adminRecipient ? null : "Missing ADMIN_ORDER_EMAIL (or fallback ADMIN_EMAIL) environment variable",
  );
  const customer = buildCustomerOrderEmail(facts);
  insert.run(
    orderId,
    "customer_order_confirmation",
    facts.customerEmail,
    customer.subject,
    bodyForStorage(customer.body),
    `order:${facts.orderNumber}:customer`,
    "queued",
    null,
  );
}

export function retryEmailOutboxRow(outboxId: number, actor: AuthUser, db: DatabaseSync = getDb()): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
  const row = db
    .prepare("SELECT email_type, recipient FROM shop_email_outbox WHERE id = ?")
    .get(outboxId) as { email_type: string; recipient: string } | undefined;
  if (!row) throw new Error("Email outbox row is not retryable");
  const adminRecipient = configuredAdminOrderEmail();
  if (
    row.email_type === "admin_order_notification" &&
    row.recipient === "missing-admin-order-email@invalid.local" &&
    !adminRecipient
  ) {
    throw new Error("Configure ADMIN_ORDER_EMAIL (or fallback ADMIN_EMAIL) before retrying the administrator notification");
  }
  const result = db
    .prepare(
      `UPDATE shop_email_outbox
       SET status = 'queued', error = NULL, next_retry_at = NULL,
           recipient = CASE
             WHEN email_type = 'admin_order_notification'
               AND recipient = 'missing-admin-order-email@invalid.local'
               AND ? IS NOT NULL THEN ?
             ELSE recipient END,
           updated_at = datetime('now')
       WHERE id = ? AND status IN ('failed','disabled')`,
    )
    .run(adminRecipient, adminRecipient, outboxId);
  if (Number(result.changes) === 0) throw new Error("Email outbox row is not retryable");
}

/**
 * Sends due rows through Resend only when real configuration exists. Missing
 * credentials are an explicit disabled/failed state, never simulated success.
 */
export async function sendDueEmails(limit = 10, db: DatabaseSync = getDb()): Promise<{
  sent: number;
  failed: number;
  disabled: boolean;
}> {
  // Configuration can be installed after orders were accepted. Rows disabled
  // solely because the recipient or Resend configuration was absent must become
  // deliverable again automatically; otherwise later configuration would never
  // flush the historical outbox without row-by-row manual intervention.
  const configuredAdminRecipient = configuredAdminOrderEmail();
  if (configuredAdminRecipient) {
    db.prepare(
      `UPDATE shop_email_outbox
       SET recipient = ?, status = 'queued', error = NULL, next_retry_at = NULL, updated_at = datetime('now')
       WHERE email_type = 'admin_order_notification'
         AND recipient = 'missing-admin-order-email@invalid.local'
         AND status IN ('queued','failed','disabled')`,
    ).run(configuredAdminRecipient);
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ORDERS_FROM_EMAIL;
  if (apiKey && from) {
    db.prepare(
      `UPDATE shop_email_outbox
       SET status = 'queued', error = NULL, next_retry_at = NULL, updated_at = datetime('now')
       WHERE status = 'disabled' AND error LIKE 'Missing email configuration:%'`,
    ).run();
  }
  db.prepare(
    `UPDATE shop_email_outbox
     SET status = 'disabled', error = 'Missing ADMIN_ORDER_EMAIL (or fallback ADMIN_EMAIL) environment variable', updated_at = datetime('now')
     WHERE status IN ('queued','failed')
       AND email_type = 'admin_order_notification'
       AND recipient = 'missing-admin-order-email@invalid.local'`,
  ).run();
  const nowEpoch = Math.floor(Date.now() / 1000);
  db.prepare(
    `UPDATE shop_email_outbox
     SET status = 'failed', error = 'Email send lease expired before provider completion', next_retry_at = NULL,
         lease_token = NULL, lease_expires_at_epoch = NULL, updated_at = datetime('now')
     WHERE status = 'sending' AND COALESCE(lease_expires_at_epoch, 0) < ?`,
  ).run(nowEpoch);
  if (!apiKey || !from) {
    const missing = [!apiKey ? "RESEND_API_KEY" : null, !from ? "ORDERS_FROM_EMAIL" : null]
      .filter(Boolean)
      .join(", ");
    db.prepare(
      `UPDATE shop_email_outbox SET status = 'disabled', error = ?, updated_at = datetime('now')
       WHERE status = 'queued'`,
    ).run(`Missing email configuration: ${missing}`);
    return { sent: 0, failed: 0, disabled: true };
  }

  const rows = db
    .prepare(
      `SELECT id, recipient, subject, body_text, idempotency_key, attempts FROM shop_email_outbox
       WHERE status IN ('queued','failed') AND (next_retry_at IS NULL OR next_retry_at <= datetime('now'))
       ORDER BY id ASC LIMIT ?`,
    )
    .all(limit) as Array<{ id: number; recipient: string; subject: string; body_text: string; idempotency_key: string; attempts: number }>;

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    // Atomically claim exactly one due row. The status predicate is part of the
    // UPDATE, so a concurrent worker that wins the race changes it first and
    // this worker observes zero changes instead of transmitting a duplicate.
    const leaseToken = randomBytes(16).toString("hex");
    const leaseExpiresAtEpoch = Math.floor(Date.now() / 1000) + 120;
    const claim = db
      .prepare(
        `UPDATE shop_email_outbox
         SET status = 'sending', attempts = attempts + 1, lease_token = ?, lease_expires_at_epoch = ?, updated_at = datetime('now')
         WHERE id = ? AND status IN ('queued','failed')
           AND (next_retry_at IS NULL OR next_retry_at <= datetime('now'))`,
      )
      .run(leaseToken, leaseExpiresAtEpoch, row.id);
    if (Number(claim.changes) === 0) continue;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // Resend supports idempotency keys for safely retried create requests.
          // The stable outbox key also gives provider-side reconciliation input.
          "Idempotency-Key": row.idempotency_key,
        },
        body: JSON.stringify({ from, to: row.recipient, subject: row.subject, text: bodyFromStorage(row.body_text) }),
        signal: AbortSignal.timeout(15_000),
      });
      const payload = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!response.ok) throw new Error(payload.message ?? `Resend HTTP ${response.status}`);
      db.prepare(
        `UPDATE shop_email_outbox SET status = 'sent', provider_message_id = ?, error = NULL,
         lease_token = NULL, lease_expires_at_epoch = NULL,
         sent_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND lease_token = ?`,
      ).run(payload.id ?? null, row.id, leaseToken);
      sent += 1;
    } catch (error) {
      failed += 1;
      const retryMinutes = Math.min(60, 2 ** Math.min(row.attempts, 5));
      db.prepare(
        `UPDATE shop_email_outbox SET status = 'failed', error = ?,
         next_retry_at = datetime('now', '+' || ? || ' minutes'), lease_token = NULL, lease_expires_at_epoch = NULL,
         updated_at = datetime('now')
         WHERE id = ? AND lease_token = ?`,
      ).run(error instanceof Error ? error.message.slice(0, 1000) : "Email send failed", retryMinutes, row.id, leaseToken);
    }
  }
  return { sent, failed, disabled: false };
}

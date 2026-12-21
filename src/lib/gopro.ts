import "server-only";

import { getDb } from "./db";


export function missingGoProPaymentConfiguration(): string[] {
  const missing: string[] = [];
  if (process.env.GOPRO_PAYMENTS_ENABLED !== "true") missing.push("GOPRO_PAYMENTS_ENABLED=true after approval and webhook tests");
  if (process.env.GOPRO_PAYMENT_PROVIDER_APPROVED !== "true") missing.push("GOPRO_PAYMENT_PROVIDER_APPROVED=true after written provider approval");
  if (!process.env.GOPRO_PAYMENT_PROVIDER_APPROVAL_REFERENCE?.trim()) missing.push("GOPRO_PAYMENT_PROVIDER_APPROVAL_REFERENCE evidence note/reference");
  if (process.env.GOPRO_STRIPE_WEBHOOK_TESTED !== "true") missing.push("GOPRO_STRIPE_WEBHOOK_TESTED=true after sandbox success/failure/refund/replay tests");
  if (!process.env.STRIPE_SECRET_KEY) missing.push("STRIPE_SECRET_KEY");
  if (!process.env.STRIPE_WEBHOOK_SECRET) missing.push("STRIPE_WEBHOOK_SECRET");
  const baseUrl = canonicalAppBaseUrl();
  if (!baseUrl) missing.push("APP_BASE_URL canonical public HTTPS origin");
  return missing;
}

export function canonicalAppBaseUrl(): string | null {
  const raw = process.env.APP_BASE_URL?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    // Random quick-tunnel names change between runs and cannot be registered as
    // a stable payment/webhook origin.
    if (url.hostname.endsWith(".trycloudflare.com")) return null;
    if (process.env.NODE_ENV === "production" && (url.protocol !== "https:" || loopback)) return null;
    if (!["https:", "http:"].includes(url.protocol)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export const GOPRO_PRODUCT = "fragforge-gopro-monthly";
export const GOPRO_AMOUNT_MINOR = 900;
export const GOPRO_CURRENCY = "usd";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function verifiedGoProCheckoutSession(session: any, expectedUserId?: number): boolean {
  if (!session || typeof session !== "object") return false;
  if (session.status !== "complete" || session.payment_status !== "paid") return false;
  if (session.mode !== "subscription") return false;
  if (Number(session.amount_total) !== GOPRO_AMOUNT_MINOR) return false;
  if (String(session.currency ?? "").toLowerCase() !== GOPRO_CURRENCY) return false;
  if (session.metadata?.product !== GOPRO_PRODUCT) return false;
  if (expectedUserId !== undefined && String(session.client_reference_id) !== String(expectedUserId)) return false;
  return Boolean(session.client_reference_id && session.subscription && session.customer);
}

/** Grants only after strict server-retrieved checkout/payment validation. */
export function grantGoProFromVerifiedSession(session: any): { userId: number; alreadyActive: boolean } {
  if (!verifiedGoProCheckoutSession(session)) throw new Error("Checkout session is not verified paid GO PRO subscription evidence");
  const userId = Number(session.client_reference_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("GO PRO session has no valid account reference");
  const db = getDb();
  const before = db.prepare("SELECT pro FROM users WHERE id = ?").get(userId) as { pro: number } | undefined;
  if (!before) throw new Error("GO PRO session belongs to an unknown account");
  db.prepare(
    `UPDATE users SET pro = 1,
     pro_stripe_customer_id = ?,
     pro_stripe_subscription_id = ?,
     pro_stripe_checkout_session_id = ?,
     pro_activated_at = COALESCE(pro_activated_at, datetime('now')),
     pro_revoked_at = NULL
     WHERE id = ?`,
  ).run(
    String(session.customer),
    String(session.subscription),
    String(session.id),
    userId,
  );
  return { userId, alreadyActive: before.pro === 1 };
}

/** Revokes subscription entitlement for verified cancellation/payment-failure lifecycle events. */
export function revokeGoProByStripeRefs(refs: {
  customer?: unknown;
  subscription?: unknown;
  checkoutSession?: unknown;
}): number {
  const customer = typeof refs.customer === "string" ? refs.customer : null;
  const subscription = typeof refs.subscription === "string" ? refs.subscription : null;
  const checkoutSession = typeof refs.checkoutSession === "string" ? refs.checkoutSession : null;
  if (!customer && !subscription && !checkoutSession) return 0;
  const result = getDb().prepare(
    `UPDATE users SET pro = 0, pro_revoked_at = datetime('now')
     WHERE pro = 1 AND (
       (? IS NOT NULL AND pro_stripe_customer_id = ?) OR
       (? IS NOT NULL AND pro_stripe_subscription_id = ?) OR
       (? IS NOT NULL AND pro_stripe_checkout_session_id = ?)
     )`,
  ).run(customer, customer, subscription, subscription, checkoutSession, checkoutSession);
  return Number(result.changes);
}

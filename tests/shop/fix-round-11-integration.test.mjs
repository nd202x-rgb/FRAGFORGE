import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { grantGoProFromVerifiedSession } = require(path.join(compiledDir, "lib/gopro.js"));
const { terminalFailureStatusForRetrievedCheckout } = require(path.join(compiledDir, "lib/shop/payments/index.js"));
const { recordVerifiedCheckoutTerminalEvent, recordVerifiedPaymentProcessingEvent, recordVerifiedRetryablePaymentFailureEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));

test("round-11 retryable card failure and historical GO PRO checkout safety", async () => {
  assert.equal(terminalFailureStatusForRetrievedCheckout({ status: "open", paymentStatus: "unpaid" }), null);
  assert.equal(terminalFailureStatusForRetrievedCheckout({ status: "complete", paymentStatus: "unpaid" }), "failed");
  assert.equal(terminalFailureStatusForRetrievedCheckout({ status: "expired", paymentStatus: "unpaid" }), "expired");
  assert.equal(terminalFailureStatusForRetrievedCheckout({ status: "complete", paymentStatus: "paid" }), null);

  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'member', 0)").run(
    "round11@example.com",
    "round11",
    "test-only",
  );
  const userId = Number(db.prepare("SELECT id FROM users WHERE email = ?").get("round11@example.com").id);

  // Regression: a payment can fail after entering processing while the hosted
  // checkout remains retryable. The failure clears only the processing marker;
  // the later checkout expiry can then close the attempt and release stock.
  const retryOrderNumber = "FF-20990211-RETRYR11";
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES (?, ?, ?, 'Round Eleven Buyer', 'awaiting_payment', 'pending', 'USD', 1300, 0, 0, 1300, 'US', ?)`,
  ).run(retryOrderNumber, userId, "retry11@example.com", `${retryOrderNumber}-idem`);
  const retryOrderId = Number(db.prepare("SELECT id FROM shop_orders WHERE order_number = ?").get(retryOrderNumber).id);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode, reconciliation_state)
     VALUES (?, 'stripe', 'created', 1300, 'USD', 'cs_round11_retry', 'pi_round11_retry', 'round11-retry', 1, 'provider_processing')`,
  ).run(retryOrderId);
  const retryEvent = {
    provider: "stripe",
    providerEventId: "evt_round11_retryable_failure",
    type: "payment_intent.payment_failed",
    providerCheckoutId: "cs_round11_retry",
    providerPaymentId: "pi_round11_retry",
    orderNumber: retryOrderNumber,
    amountMinor: 1300,
    currency: "USD",
    liveMode: true,
    rawPayloadJson: "{}",
  };
  const retryable = recordVerifiedRetryablePaymentFailureEvent({ orderId: retryOrderId, event: retryEvent, db });
  assert.equal(retryable.replay, false);
  assert.equal(
    db.prepare("SELECT reconciliation_state FROM shop_payments WHERE provider_checkout_id = 'cs_round11_retry'").get().reconciliation_state,
    null,
  );
  recordVerifiedCheckoutTerminalEvent({
    orderId: retryOrderId,
    event: { ...retryEvent, providerEventId: "evt_round11_checkout_expired", type: "checkout.session.expired" },
    terminalStatus: "expired",
    db,
  });
  assert.equal(db.prepare("SELECT status FROM shop_payments WHERE provider_checkout_id = 'cs_round11_retry'").get().status, "expired");
  assert.equal(db.prepare("SELECT payment_status FROM shop_orders WHERE id = ?").get(retryOrderId).payment_status, "expired");

  // A delayed decline whose provider payment is already processing again is
  // stale evidence. Recording the authoritative processing state must keep the
  // processing marker, so checkout expiry still cannot release reserved stock.
  const staleOrderNumber = "FF-20990211-STALER11";
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES (?, ?, ?, 'Round Eleven Buyer', 'awaiting_payment', 'pending', 'USD', 1400, 0, 0, 1400, 'US', ?)`,
  ).run(staleOrderNumber, userId, "stale11@example.com", `${staleOrderNumber}-idem`);
  const staleOrderId = Number(db.prepare("SELECT id FROM shop_orders WHERE order_number = ?").get(staleOrderNumber).id);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'created', 1400, 'USD', 'cs_round11_stale', 'pi_round11_stale', 'round11-stale', 1)`,
  ).run(staleOrderId);
  const staleEvent = {
    ...retryEvent,
    providerEventId: "evt_round11_stale_decline",
    providerCheckoutId: "cs_round11_stale",
    providerPaymentId: "pi_round11_stale",
    orderNumber: staleOrderNumber,
    amountMinor: 1400,
  };
  recordVerifiedPaymentProcessingEvent({ orderId: staleOrderId, event: staleEvent, db });
  assert.equal(
    db.prepare("SELECT reconciliation_state FROM shop_payments WHERE provider_checkout_id = 'cs_round11_stale'").get().reconciliation_state,
    "provider_processing",
  );
  assert.throws(
    () => recordVerifiedCheckoutTerminalEvent({
      orderId: staleOrderId,
      event: { ...staleEvent, providerEventId: "evt_round11_stale_expired", type: "checkout.session.expired" },
      terminalStatus: "expired",
      db,
    }),
    /still processing/,
  );

  db.prepare(
    `UPDATE users SET pro = 0, pro_revoked_at = datetime('now'),
     pro_stripe_customer_id = 'cus_round11', pro_stripe_subscription_id = 'sub_round11',
     pro_stripe_checkout_session_id = 'cs_round11' WHERE id = ?`,
  ).run(userId);

  process.env.STRIPE_SECRET_KEY = "round11_test_only_stripe_key_placeholder";
  const originalFetch = globalThis.fetch;
  let subscriptionStatus = "canceled";
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (!target.includes("/subscriptions/sub_round11")) throw new Error(`unexpected Stripe test URL ${target}`);
    return new Response(JSON.stringify({ id: "sub_round11", customer: "cus_round11", status: subscriptionStatus }), { status: 200 });
  };
  const historicalPaidSession = {
    id: "cs_round11",
    status: "complete",
    payment_status: "paid",
    mode: "subscription",
    amount_total: 900,
    currency: "usd",
    metadata: { product: "fragforge-gopro-monthly" },
    client_reference_id: String(userId),
    subscription: "sub_round11",
    customer: "cus_round11",
  };

  try {
    const cancelled = await grantGoProFromVerifiedSession(historicalPaidSession);
    assert.equal(cancelled.granted, false);
    assert.equal(cancelled.subscriptionStatus, "canceled");
    const stillRevoked = db.prepare("SELECT pro, pro_revoked_at FROM users WHERE id = ?").get(userId);
    assert.equal(stillRevoked.pro, 0);
    assert.ok(stillRevoked.pro_revoked_at);

    subscriptionStatus = "active";
    const active = await grantGoProFromVerifiedSession(historicalPaidSession);
    assert.equal(active.granted, true);
    const activeUser = db.prepare("SELECT pro, pro_revoked_at FROM users WHERE id = ?").get(userId);
    assert.equal(activeUser.pro, 1);
    assert.equal(activeUser.pro_revoked_at, null);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }
});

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

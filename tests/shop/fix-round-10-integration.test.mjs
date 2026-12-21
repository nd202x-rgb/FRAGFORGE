import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createManualProductDraft } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { calculateProductPrice, createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { upsertSupplyDestination } = require(path.join(compiledDir, "lib/shop/suppliers.js"));
const { releaseExpiredStockReservations } = require(path.join(compiledDir, "lib/shop/stock.js"));
const { recordVerifiedCheckoutTerminalEvent, recordVerifiedPaidEvent, recordVerifiedPaymentProcessingEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { fulfillmentPaymentEligibility } = require(path.join(compiledDir, "lib/shop/orders.js"));
const { getAdminOverviewMetrics } = require(path.join(compiledDir, "lib/shop/dashboard.js"));
const { createHostedCheckoutForOrder } = require(path.join(compiledDir, "lib/shop/payments/service.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };

function insertOrder(orderNumber, totalMinor, status = "awaiting_payment", paymentStatus = "pending") {
  dbInsertOrder(orderNumber, totalMinor, status, paymentStatus);
  return dbGetOrderId(orderNumber);
}

let db;
function dbInsertOrder(orderNumber, totalMinor, status, paymentStatus) {
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES (?, 1, ?, 'Round Ten Buyer', ?, ?, 'USD', ?, 0, 0, ?, 'US', ?)`,
  ).run(orderNumber, `${orderNumber.toLowerCase()}@example.com`, status, paymentStatus, totalMinor, totalMinor, `${orderNumber}-idem`);
}
function dbGetOrderId(orderNumber) {
  return Number(db.prepare("SELECT id FROM shop_orders WHERE order_number = ?").get(orderNumber).id);
}
function insertItem(orderId, productId, quantity, unitPrice) {
  const result = db.prepare(
    `INSERT INTO shop_order_items (order_id, product_id, product_slug, product_title, quantity, unit_price_minor, line_total_minor, currency)
     VALUES (?, ?, 'round-ten-collectible', 'Round Ten Collectible', ?, ?, ?, 'USD')`,
  ).run(orderId, productId, quantity, unitPrice, quantity * unitPrice);
  return Number(result.lastInsertRowid);
}
function paymentEvent(orderNumber, checkoutId, paymentId, eventId, amountMinor, liveMode = true) {
  return {
    provider: "stripe",
    providerEventId: eventId,
    type: "payment_intent.processing",
    providerCheckoutId: checkoutId,
    providerPaymentId: paymentId,
    orderNumber,
    amountMinor,
    currency: "USD",
    liveMode,
    rawPayloadJson: "{}",
  };
}

test("round-10 payment stock revalidation/live mode, exact destination shipping and duplicate-refund revenue", async () => {
  db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");

  // Blank destination delivery facts cannot be stored as verified, and legacy
  // rows in that state fail closed instead of silently inheriting base cost.
  createPricingRule({ productId: null, profitType: "fixed", fixedProfitMinor: 500, minimumProfitMinor: 0, roundingIncrementMinor: 1, roundingMode: "none", targetCurrency: "USD", active: true }, admin.id, db);
  const { productId } = createManualProductDraft({
    title: "Round Ten Collectible",
    description: "round ten verification fixture",
    categorySlug: "diecast-model-cars",
    categoryName: "Diecast Cars",
    supplierName: "Round Ten Supplier",
    supplierProductUrl: "https://supplier.example/item/round-ten",
    supplierCostMinor: 1000,
    supplierShippingMinor: 200,
    costCurrency: "USD",
    availabilityState: "available",
    stockQuantity: 1,
    shipsTo: ["US"],
    verificationNotes: "round ten verification",
    images: [{ url: "/uploads/products/round10.png", alt: "test", rightsStatus: "approved" }],
    variants: [],
  }, admin, db);
  const supply = db.prepare("SELECT id FROM shop_product_supply WHERE product_id = ? AND variant_id IS NULL").get(productId);
  assert.throws(
    () => upsertSupplyDestination(supply.id, { countryCode: "US", shippingCostMinor: null, currency: "USD", verified: true }, admin, db),
    /exact shipping cost and currency/,
  );
  db.prepare("UPDATE shop_product_supply_destinations SET shipping_cost_minor = NULL WHERE supply_id = ? AND country_code = 'US'").run(supply.id);
  assert.throws(
    () => calculateProductPrice({ productId, destinationCountryCode: "US", persistSnapshot: false, db }),
    /shipping cost to US is not verified|cannot inherit the base delivery cost/,
  );
  db.prepare("UPDATE shop_product_supply_destinations SET shipping_cost_minor = 200 WHERE supply_id = ? AND country_code = 'US'").run(supply.id);

  // Provider processing is a first-class non-paid state: expired unpaid holds
  // remain locked while money movement is unresolved, live/test mismatches are
  // refused, and terminal capture revalidates/reacquires stock atomically.
  const orderNumber = "FF-20990211-PROCES10";
  const orderId = insertOrder(orderNumber, 1700);
  const orderItemId = insertItem(orderId, productId, 1, 1700);
  const reservationInsert = db.prepare(
    `INSERT INTO shop_stock_reservations (order_item_id, supply_id, quantity, status, expires_at)
     VALUES (?, ?, 1, 'active', '2000-01-01 00:00:00')`,
  ).run(orderItemId, supply.id);
  const reservationId = Number(reservationInsert.lastInsertRowid);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'created', 1700, 'USD', 'cs_round10_processing', 'round10-processing', 1)`,
  ).run(orderId);
  assert.throws(
    () => recordVerifiedPaymentProcessingEvent({ orderId, event: paymentEvent(orderNumber, "cs_round10_processing", "pi_round10", "evt_round10_wrong_mode", 1700, false), db }),
    /live\/test mode/,
  );
  const processing = recordVerifiedPaymentProcessingEvent({
    orderId,
    event: paymentEvent(orderNumber, "cs_round10_processing", "pi_round10", "evt_round10_processing", 1700, true),
    db,
  });
  assert.equal(processing.replay, false);
  assert.equal(db.prepare("SELECT reconciliation_state FROM shop_payments WHERE provider_checkout_id = 'cs_round10_processing'").get().reconciliation_state, "provider_processing");
  db.prepare("UPDATE shop_stock_reservations SET expires_at = '2000-01-01 00:00:00' WHERE id = ?").run(reservationId);
  assert.equal(releaseExpiredStockReservations(db), 0);
  assert.equal(db.prepare("SELECT status FROM shop_stock_reservations WHERE id = ?").get(reservationId).status, "active");

  // Simulate the exact oversell race: the original hold was released while a
  // competing active hold consumed the last finite unit before late capture.
  db.prepare("UPDATE shop_stock_reservations SET status = 'released', released_at = datetime('now') WHERE id = ?").run(reservationId);
  const competingOrderId = insertOrder("FF-20990211-COMPETE10", 1700);
  const competingItemId = insertItem(competingOrderId, productId, 1, 1700);
  db.prepare(
    `INSERT INTO shop_stock_reservations (order_item_id, supply_id, quantity, status, expires_at)
     VALUES (?, ?, 1, 'active', datetime('now', '+1 hour'))`,
  ).run(competingItemId, supply.id);
  const paid = recordVerifiedPaidEvent({
    orderId,
    event: { ...paymentEvent(orderNumber, "cs_round10_processing", "pi_round10", "evt_round10_paid", 1700, true), type: "payment_intent.succeeded" },
    db,
  });
  assert.equal(paid.replay, false);
  const captured = db.prepare("SELECT status, reconciliation_state FROM shop_payments WHERE provider_checkout_id = 'cs_round10_processing'").get();
  assert.equal(captured.status, "paid");
  assert.equal(captured.reconciliation_state, "late_capture_stock_review");
  assert.equal(db.prepare("SELECT payment_status FROM shop_orders WHERE id = ?").get(orderId).payment_status, "paid");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_payment_manual_reviews WHERE review_type = 'late_capture' AND status = 'pending'").get().count, 1);
  assert.equal(fulfillmentPaymentEligibility(db, orderId, "paid").eligible, false);

  // Stripe hosted checkout is restricted to synchronous card capture and the
  // provider-authoritative live mode is persisted on the immutable attempt.
  process.env.SHOP_PAYMENT_PROVIDER = "stripe";
  process.env.SHOP_CHECKOUT_ENABLED = "true";
  process.env.STRIPE_SECRET_KEY = "round10_test_only_stripe_key_placeholder";
  process.env.SHOP_STRIPE_WEBHOOK_SECRET = "whsec_round10";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVED = "true";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE = "round-ten-test-attestation";
  process.env.APP_BASE_URL = "https://shop.example";
  const hostedOrderId = insertOrder("FF-20990211-AABBCCDD", 2500, "pending", "unpaid");
  assert.ok(hostedOrderId > 0);
  const originalFetch = globalThis.fetch;
  let sawCardOnly = false;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith("/checkout/sessions")) {
      const body = new URLSearchParams(init.body);
      sawCardOnly = body.get("payment_method_types[0]") === "card" && body.get("payment_method_types[1]") === null && body.get("payment_intent_data[capture_method]") === "automatic";
      return new Response(JSON.stringify({ id: "cs_round10_live", url: "https://checkout.stripe.com/round10", livemode: true, expires_at: Math.floor(Date.now() / 1000) + 3600 }), { status: 200 });
    }
    throw new Error(`unexpected Stripe test URL ${target}`);
  };
  try {
    const checkout = await createHostedCheckoutForOrder({ input: { orderNumber: "FF-20990211-AABBCCDD", idempotencyKey: "round10-client-key" }, user: admin, db });
    assert.equal(checkout.status, "created");
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(sawCardOnly, true);
  assert.equal(db.prepare("SELECT live_mode FROM shop_payments WHERE provider_checkout_id = 'cs_round10_live'").get().live_mode, 1);

  // A late terminal webhook for an immutable superseded hosted checkout closes
  // only that old row. It must not downgrade or release the replacement attempt
  // that now owns the customer's payable checkout flow.
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'expired', 2500, 'USD', 'cs_round10_superseded', 'round10-superseded', 1)`,
  ).run(hostedOrderId);
  recordVerifiedCheckoutTerminalEvent({
    orderId: hostedOrderId,
    event: paymentEvent("FF-20990211-AABBCCDD", "cs_round10_superseded", "pi_round10_superseded", "evt_round10_superseded_expired", 2500, true),
    terminalStatus: "expired",
    db,
  });
  assert.equal(db.prepare("SELECT payment_status FROM shop_orders WHERE id = ?").get(hostedOrderId).payment_status, "pending");
  assert.equal(db.prepare("SELECT status FROM shop_payments WHERE provider_checkout_id = 'cs_round10_live'").get().status, "created");

  // Refunding a quarantined duplicate capture must not erase revenue supplied
  // by the legitimate capture that actually funds the order.
  const revenueBefore = getAdminOverviewMetrics(admin, db).revenue.find((row) => row.currency === "USD")?.amountMinor ?? 0;
  const revenueOrderId = insertOrder("FF-20990211-REVENUE10", 10000, "paid", "paid");
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'paid', 10000, 'USD', 'cs_round10_legit', 'pi_round10_legit', 'round10-legit', 0)`,
  ).run(revenueOrderId);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode, refunded_minor, reconciliation_state)
     VALUES (?, 'stripe', 'refunded', 10000, 'USD', 'cs_round10_dupe', 'pi_round10_dupe', 'round10-dupe', 0, 10000, 'duplicate_capture_refunded')`,
  ).run(revenueOrderId);
  const metrics = getAdminOverviewMetrics(admin, db);
  assert.equal((metrics.revenue.find((row) => row.currency === "USD")?.amountMinor ?? 0) - revenueBefore, 10000);

  delete process.env.SHOP_PAYMENT_PROVIDER;
  delete process.env.SHOP_CHECKOUT_ENABLED;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.SHOP_STRIPE_WEBHOOK_SECRET;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVED;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE;
  delete process.env.APP_BASE_URL;
});

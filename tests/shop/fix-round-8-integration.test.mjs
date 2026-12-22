import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createManualProductDraft, transitionProductStatus, listPublishedProducts } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { createPricingRule, selectSupplyForProduct } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { releaseExpiredStockReservations } = require(path.join(compiledDir, "lib/shop/stock.js"));
const { recordVerifiedPaidEvent, recordVerifiedRefundEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { fulfillmentPaymentEligibility } = require(path.join(compiledDir, "lib/shop/orders.js"));
const { createHostedCheckoutForOrder } = require(path.join(compiledDir, "lib/shop/payments/service.js"));
const { validateOwnedChatMediaReference } = require(path.join(compiledDir, "lib/chat-media.js"));
const { validateChatMediaBytes } = require(path.join(compiledDir, "lib/media-validation.js"));
const { readBoundedMultipart } = require(path.join(compiledDir, "lib/http-upload.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

test("round-8 payment races, duplicate capture quarantine, bounded stock holds, exact availability and media validation", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");
  db.prepare("INSERT INTO users (id, email, username, password_hash) VALUES (2, 'member@example.com', 'member', 'test-only')").run();
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shop_payment_manual_reviews'").get());
  assert.ok(db.prepare("PRAGMA table_info(shop_stock_reservations)").all().some((column) => column.name === "expires_at"));

  createPricingRule({ productId: null, profitType: "fixed", fixedProfitMinor: 500, minimumProfitMinor: 0, roundingIncrementMinor: 1, roundingMode: "none", targetCurrency: "USD", active: true }, admin.id, db);
  const { productId } = createManualProductDraft({
    title: "Round Eight Exact Variant",
    description: "round eight availability test",
    categorySlug: "diecast-model-cars",
    categoryName: "Diecast Cars",
    supplierName: "Round Eight Supplier",
    supplierProductUrl: "https://supplier.example/item/round-eight",
    supplierCostMinor: 1000,
    supplierShippingMinor: 100,
    costCurrency: "USD",
    availabilityState: "available",
    stockQuantity: 3,
    shipsTo: ["US"],
    verificationNotes: "round eight verification",
    images: [{ url: "/uploads/products/round8.png", alt: "test", rightsStatus: "approved" }],
    variants: [{ sku: "FF-R8-ONE", name: "One", supplierCostMinor: 1000, supplierShippingMinor: 100, availabilityState: "available", stockStatus: "in_stock" }],
  }, admin, db);
  publish(productId, db);
  const variant = db.prepare("SELECT id FROM shop_product_variants WHERE sku = 'FF-R8-ONE'").get();
  db.prepare("UPDATE shop_product_supply SET verified_at = NULL WHERE product_id = ? AND variant_id = ?").run(productId, variant.id);

  // An unverified exact supplier row is unknown truth, not permission to fall
  // back to the generic parent row in either filtering or pricing selection.
  assert.equal(listPublishedProducts({ query: "Round Eight Exact Variant", availability: "available", db }).length, 0);
  assert.equal(listPublishedProducts({ query: "Round Eight Exact Variant", availability: "unknown", db }).length, 1);
  assert.equal(selectSupplyForProduct(db, productId, variant.id), undefined);

  // Expired unpaid holds stop consuming finite stock and become released audit
  // rows rather than permanently locking inventory.
  db.prepare("UPDATE shop_product_supply SET verified_at = datetime('now') WHERE product_id = ? AND variant_id = ?").run(productId, variant.id);
  const supply = db.prepare("SELECT id FROM shop_product_supply WHERE product_id = ? AND variant_id IS NULL").get(productId);
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990204-R8STOCK', 1, 'stock@example.com', 'Stock Buyer', 'awaiting_payment', 'expired', 'USD', 1000, 0, 0, 1000, 'US', 'round8-stock-order')`,
  ).run();
  const stockOrder = db.prepare("SELECT id FROM shop_orders WHERE order_number = 'FF-20990204-R8STOCK'").get();
  const itemInsert = db.prepare(
    `INSERT INTO shop_order_items (order_id, product_id, product_slug, product_title, quantity, unit_price_minor, line_total_minor, currency)
     VALUES (?, ?, 'round-eight-exact-variant', 'Round Eight Exact Variant', 2, 1000, 2000, 'USD')`,
  ).run(stockOrder.id, productId);
  db.prepare(
    `INSERT INTO shop_stock_reservations (order_item_id, supply_id, quantity, status, expires_at)
     VALUES (?, ?, 2, 'active', '2000-01-01 00:00:00')`,
  ).run(Number(itemInsert.lastInsertRowid), supply.id);
  assert.equal(releaseExpiredStockReservations(db), 1);
  assert.equal(db.prepare("SELECT status FROM shop_stock_reservations").get().status, "released");
  assert.equal(selectSupplyForProduct(db, productId, null).stock_quantity, 3);

  // A second verified capture is quarantined rather than becoming normal paid
  // fulfillment state. The first capture remains the only order-level capture.
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990204-R8DUPE', 1, 'dupe@example.com', 'Duplicate Buyer', 'paid', 'paid', 'USD', 2000, 0, 0, 2000, 'US', 'round8-dupe-order')`,
  ).run();
  const duplicateOrder = db.prepare("SELECT id FROM shop_orders WHERE order_number = 'FF-20990204-R8DUPE'").get();
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'paid', 2000, 'USD', 'cs_first', 'pi_first', 'round8-first', 0)`,
  ).run(duplicateOrder.id);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, idempotency_key, live_mode)
     VALUES (?, 'stripe', 'created', 2000, 'USD', 'cs_second', 'round8-second', 0)`,
  ).run(duplicateOrder.id);
  const result = recordVerifiedPaidEvent({
    orderId: duplicateOrder.id,
    event: {
      provider: "stripe",
      providerEventId: "evt_round8_duplicate",
      type: "checkout.session.completed",
      providerCheckoutId: "cs_second",
      providerPaymentId: "pi_second",
      orderNumber: "FF-20990204-R8DUPE",
      amountMinor: 2000,
      currency: "USD",
      rawPayloadJson: "{}",
    },
    db,
  });
  assert.equal(result.replay, false);
  const duplicatePayment = db.prepare("SELECT status, reconciliation_state FROM shop_payments WHERE provider_checkout_id = 'cs_second'").get();
  assert.equal(duplicatePayment.status, "created");
  assert.equal(duplicatePayment.reconciliation_state, "duplicate_capture_review");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_payment_manual_reviews WHERE review_type = 'duplicate_capture' AND status = 'pending'").get().count, 1);
  assert.equal(fulfillmentPaymentEligibility(db, duplicateOrder.id, "paid").eligible, false);
  const duplicateRefund = recordVerifiedRefundEvent({
    orderId: duplicateOrder.id,
    event: {
      provider: "stripe",
      providerEventId: "evt_round8_duplicate_refund",
      type: "refund.updated",
      providerCheckoutId: "cs_second",
      providerPaymentId: "pi_second",
      providerRefundId: "re_second",
      orderNumber: "FF-20990204-R8DUPE",
      amountMinor: 2000,
      currency: "USD",
      rawPayloadJson: "{}",
    },
    providerCumulativeRefundedMinor: 2000,
    db,
  });
  assert.equal(duplicateRefund.refundState, "refunded");
  assert.equal(db.prepare("SELECT status FROM shop_payments WHERE provider_checkout_id = 'cs_second'").get().status, "refunded");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_payment_manual_reviews WHERE status = 'resolved'").get().count, 1);
  assert.equal(fulfillmentPaymentEligibility(db, duplicateOrder.id, "paid").eligible, true);

  // If a concurrent payment/cancellation makes the order unpayable while the
  // provider session call is in flight, publication is rolled back and the
  // provider checkout is expired/voided rather than left able to collect money.
  process.env.SHOP_PAYMENT_PROVIDER = "stripe";
  process.env.SHOP_CHECKOUT_ENABLED = "true";
  process.env.STRIPE_SECRET_KEY = "stripe-test-key-placeholder";
  process.env.SHOP_STRIPE_WEBHOOK_SECRET = "whsec_round8";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVED = "true";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE = "round-eight-test-attestation";
  process.env.APP_BASE_URL = "https://shop.example";
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990204-AABBCCDD', 1, 'race@example.com', 'Race Buyer', 'pending', 'unpaid', 'USD', 2000, 0, 0, 2000, 'US', 'round8-race-order')`,
  ).run();
  const originalFetch = globalThis.fetch;
  let expireCalled = false;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith("/checkout/sessions") && String(init.method ?? "POST") === "POST") {
      assert.match(String(init.headers?.["Idempotency-Key"]), /round8-client-key/);
      db.prepare("UPDATE shop_orders SET status = 'paid', payment_status = 'paid' WHERE order_number = 'FF-20990204-AABBCCDD'").run();
      return new Response(JSON.stringify({ id: "cs_race", url: "https://checkout.stripe.com/race", expires_at: Math.floor(Date.now() / 1000) + 3600 }), { status: 200 });
    }
    if (target.includes("/checkout/sessions/cs_race/expire")) {
      expireCalled = true;
      return new Response(JSON.stringify({ status: "expired" }), { status: 200 });
    }
    if (target.includes("/checkout/sessions/cs_race")) {
      return new Response(JSON.stringify({ status: "open", payment_status: "unpaid" }), { status: 200 });
    }
    throw new Error(`unexpected Stripe test URL ${target}`);
  };
  try {
    await assert.rejects(
      () => createHostedCheckoutForOrder({ input: { orderNumber: "FF-20990204-AABBCCDD", idempotencyKey: "round8-client-key" }, user: admin, db }),
      /stopped being payable|superseded/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(expireCalled, true);
  const raceAttempt = db.prepare("SELECT status, provider_checkout_id FROM shop_payments WHERE order_id = (SELECT id FROM shop_orders WHERE order_number = 'FF-20990204-AABBCCDD')").get();
  assert.equal(raceAttempt.status, "failed");
  assert.equal(raceAttempt.provider_checkout_id, null);

  // Media ownership is immutable at attachment time, and file type derives from
  // structurally validated bytes rather than the multipart client's MIME label.
  assert.ok(validateOwnedChatMediaReference({ userId: 1, mediaUrl: "/uploads/chat/c1-abc.png", mediaType: "image/png" }));
  assert.equal(validateOwnedChatMediaReference({ userId: 2, mediaUrl: "/uploads/chat/c1-abc.png", mediaType: "image/png" }), null);
  assert.equal(validateOwnedChatMediaReference({ userId: 1, mediaUrl: "/uploads/chat/c1-abc.png", mediaType: "application/pdf" }), null);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  assert.equal(validateChatMediaBytes(new Uint8Array(png))?.contentType, "image/png");
  assert.equal(validateChatMediaBytes(new Uint8Array(Buffer.from("not an image"))), null);
  const boundary = "round8boundary";
  const multipart = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    png,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const parsed = await readBoundedMultipart(new Request("https://example.test/upload", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": String(multipart.length) },
    body: multipart,
  }), { maxBytes: 1024 * 1024 });
  assert.equal(parsed.files.length, 1);
  assert.equal(validateChatMediaBytes(parsed.files[0].bytes)?.extension, "png");

  delete process.env.SHOP_PAYMENT_PROVIDER;
  delete process.env.SHOP_CHECKOUT_ENABLED;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.SHOP_STRIPE_WEBHOOK_SECRET;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVED;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE;
});

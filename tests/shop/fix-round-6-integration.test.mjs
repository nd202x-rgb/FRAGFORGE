import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createSession } = require(path.join(compiledDir, "lib/auth.js"));
const { missingGoProPaymentConfiguration } = require(path.join(compiledDir, "lib/gopro.js"));
const { persistentUploadsDirectory } = require(path.join(compiledDir, "lib/data-paths.js"));
const { createManualProductDraft, transitionProductStatus, listPublishedProducts } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { addCartItem } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { transitionOrderStatus, fulfillmentPaymentEligibility } = require(path.join(compiledDir, "lib/shop/orders.js"));
const { deleteProductImage } = require(path.join(compiledDir, "lib/shop/dashboard.js"));
const { createHostedCheckoutForOrder } = require(path.join(compiledDir, "lib/shop/payments/service.js"));
const { StripeShopPaymentProvider } = require(path.join(compiledDir, "lib/shop/payments/stripe.js"));
const { recordVerifiedCheckoutTerminalEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { normalizeAliExpressOfficialImport } = require(path.join(compiledDir, "lib/suppliers/aliexpress.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

test("round-6 immutable payment attempts, partial-refund resolution, exact variant availability, media tombstones and SKU privacy", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");

  // Registration must not leave a committed account when production session
  // creation fails closed for missing server secrets. This mirrors the route's
  // transaction boundary directly because the route also depends on Next cookies.
  const priorNodeEnv = process.env.NODE_ENV;
  const priorEncryptionKey = process.env.SHOP_DATA_ENCRYPTION_KEY;
  const priorSessionSecret = process.env.SHOP_SESSION_SECRET;
  process.env.NODE_ENV = "production";
  delete process.env.SHOP_DATA_ENCRYPTION_KEY;
  delete process.env.SHOP_SESSION_SECRET;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO users (id, email, username, password_hash) VALUES (2, 'atomic@example.com', 'atomicuser', 'test-only')").run();
    assert.throws(() => createSession(2, db), /SHOP_SESSION_SECRET/);
    db.exec("ROLLBACK");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  } finally {
    process.env.NODE_ENV = priorNodeEnv;
    if (priorEncryptionKey) process.env.SHOP_DATA_ENCRYPTION_KEY = priorEncryptionKey;
    if (priorSessionSecret) process.env.SHOP_SESSION_SECRET = priorSessionSecret;
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users WHERE email = 'atomic@example.com'").get().count, 0);

  // GO PRO has an explicit independent launch gate even when legacy Stripe key
  // configuration exists; request Host can never construct redirect URLs.
  delete process.env.GOPRO_PAYMENTS_ENABLED;
  delete process.env.GOPRO_PAYMENT_PROVIDER_APPROVED;
  delete process.env.GOPRO_STRIPE_WEBHOOK_TESTED;
  assert.ok(missingGoProPaymentConfiguration().length >= 3);

  // Expanded original editorial corpus and explicit refund-resolution schema exist.
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM encyclopedia_articles WHERE status = 'published'").get().count, 15);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shop_order_refund_resolutions'").get());

  // Exact variant supply availability is public per variant and does not leak
  // across variants, while product-level availability is deterministically aggregated.
  createPricingRule({ productId: null, profitType: "fixed", fixedProfitMinor: 500, minimumProfitMinor: 0, roundingIncrementMinor: 1, roundingMode: "none", targetCurrency: "USD", active: true }, admin.id, db);
  const { productId } = createManualProductDraft({
    title: "Round Six Variant Car",
    description: "variant availability test",
    categorySlug: "diecast-model-cars",
    categoryName: "Diecast Cars",
    supplierName: "Round Six Supplier",
    supplierProductUrl: "https://supplier.example/item/round-six",
    supplierCostMinor: 1000,
    supplierShippingMinor: 100,
    costCurrency: "USD",
    availabilityState: "available",
    shipsTo: ["US"],
    verificationNotes: "round six test verification",
    images: [{ url: "/uploads/products/round6-catalog.png", alt: "test", rightsStatus: "approved" }],
    variants: [
      { sku: "FF-R6-RED", name: "Red", supplierVariantId: "supplier-red-secret", supplierCostMinor: 1000, supplierShippingMinor: 100, availabilityState: "available", stockStatus: "in_stock" },
      { sku: "FF-R6-BLUE", name: "Blue", supplierVariantId: "supplier-blue-secret", supplierCostMinor: 1000, supplierShippingMinor: 100, availabilityState: "out_of_stock", stockStatus: "out_of_stock" },
    ],
  }, admin, db);
  publish(productId, db);
  const publicProduct = listPublishedProducts({ query: "Round Six Variant Car", db }).find((product) => product.slug === "round-six-variant-car");
  assert.ok(publicProduct);
  assert.equal(publicProduct.availability, "available");
  assert.equal(publicProduct.variants.find((variant) => variant.name === "Red").availability, "available");
  assert.equal(publicProduct.variants.find((variant) => variant.name === "Blue").availability, "unavailable");
  assert.equal(publicProduct.variants.some((variant) => /supplier-(red|blue)-secret/.test(variant.sku)), false);

  // Catalog availability filters use the same exact-variant precedence as
  // checkout: a generic available supply row cannot mask a newer exact
  // out-of-stock variant row.
  const trap = createManualProductDraft({
    title: "Round Six Filter Trap",
    description: "exact availability filter test",
    categorySlug: "diecast-model-cars",
    categoryName: "Diecast Cars",
    supplierName: "Round Six Supplier",
    supplierProductUrl: "https://supplier.example/item/filter-trap",
    supplierCostMinor: 1000,
    supplierShippingMinor: 100,
    costCurrency: "USD",
    availabilityState: "available",
    shipsTo: ["US"],
    verificationNotes: "round six filter trap verification",
    images: [{ url: "/uploads/products/round6-filter.png", alt: "test", rightsStatus: "approved" }],
    variants: [
      { sku: "FF-R6-TRAP", name: "Trap", supplierVariantId: "supplier-trap-secret", supplierCostMinor: 1000, supplierShippingMinor: 100, availabilityState: "out_of_stock", stockStatus: "in_stock" },
    ],
  }, admin, db);
  publish(trap.productId, db);
  assert.equal(listPublishedProducts({ query: "Round Six Filter Trap", availability: "available", db }).length, 0);
  assert.equal(listPublishedProducts({ query: "Round Six Filter Trap", availability: "unavailable", db }).length, 1);
  const trapVariant = db.prepare("SELECT id FROM shop_product_variants WHERE sku = 'FF-R6-TRAP'").get();
  const cartInsert = db.prepare("INSERT INTO shop_carts (token, currency) VALUES ('round6-cart', 'USD')").run();
  assert.throws(
    () => addCartItem({ cartId: Number(cartInsert.lastInsertRowid), productId: trap.productId, variantId: trapVariant.id, quantity: 1, db }),
    /availability is not currently verified/,
  );

  // A partial refund alone deadlocks fulfillment until an explicit admin resolution
  // covers the exact refunded amount; later refunds invalidate it again.
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990202-ROUND6AA', 1, 'customer@example.com', 'Customer', 'paid', 'partially_refunded', 'USD', 1000, 0, 0, 1000, 'US', 'round6-order')`,
  ).run();
  const order = db.prepare("SELECT id FROM shop_orders WHERE order_number = 'FF-20990202-ROUND6AA'").get();
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode, refunded_minor)
     VALUES (?, 'stripe', 'partially_refunded', 1000, 'USD', 'checkout-r6', 'payment-r6', 'round6-payment', 0, 100)`,
  ).run(order.id);
  assert.equal(fulfillmentPaymentEligibility(db, order.id, "partially_refunded").eligible, false);
  assert.throws(() => transitionOrderStatus({ orderId: order.id, status: "confirmed", actor: admin, db }), /partial refund requires/);
  db.prepare(
    `INSERT INTO shop_order_refund_resolutions (order_id, refunded_minor_covered, resolution_type, cancelled_item_ids_json, reason, actor_user_id)
     VALUES (?, 100, 'continue_fulfillment', '[]', 'goodwill partial refund; fulfillment reviewed', 1)`,
  ).run(order.id);
  assert.equal(fulfillmentPaymentEligibility(db, order.id, "partially_refunded").eligible, true);
  transitionOrderStatus({ orderId: order.id, status: "confirmed", actor: admin, db });
  db.prepare("UPDATE shop_payments SET refunded_minor = 150 WHERE order_id = ?").run(order.id);
  assert.equal(fulfillmentPaymentEligibility(db, order.id, "partially_refunded").eligible, false);

  // Deleting local image rows tombstones their backing bytes when unreferenced.
  const uploadDir = persistentUploadsDirectory("products");
  mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(uploadDir, "round6-image.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  db.prepare(
    `INSERT INTO shop_products (slug, title, description, status, content_rights_status, authenticity_status, verification_notes)
     VALUES ('round6-media-product', 'Round Six Media', '', 'published', 'approved', 'licensed', 'test')`,
  ).run();
  const mediaProduct = db.prepare("SELECT id FROM shop_products WHERE slug = 'round6-media-product'").get();
  const imageInsert = db.prepare(
    `INSERT INTO shop_product_images (product_id, url, rights_status) VALUES (?, '/uploads/products/round6-image.png', 'approved')`,
  ).run(mediaProduct.id);
  deleteProductImage(admin, Number(imageInsert.lastInsertRowid), db);
  assert.equal(existsSync(path.join(uploadDir, "round6-image.png")), false);

  // Official API normalization creates independent FragForge public SKUs while
  // retaining supplier variant identifiers only in the private supplier field.
  const normalized = normalizeAliExpressOfficialImport({
    detailPayload: {
      result: {
        subject: "Round six collectible",
        store_name: "Round Six Store",
        offer_sale_price: 12.34,
        currency: "USD",
        sku_list: [{ sku_id: "supplier-secret-variant", stock: 3 }],
      },
    },
    freightPayload: { result: { freight_amount: 3.21, delivery_days: 12 } },
    productUrl: "https://www.aliexpress.com/item/1234567896.html",
    productId: "1234567896",
    countryCode: "US",
    currency: "USD",
  });
  assert.equal(normalized.variants.length, 1);
  assert.equal(normalized.variants[0].supplierVariantId, "supplier-secret-variant");
  assert.notEqual(normalized.variants[0].sku, "supplier-secret-variant");
  assert.match(normalized.variants[0].sku, /^FFV-[A-Z0-9]{20}$/);
  assert.equal(normalized.variants[0].name.includes("supplier-secret-variant"), false);

  // Replacement hosted checkouts use immutable rows and fresh provider idempotency
  // keys. The first checkout binding remains queryable for late webhook reconciliation.
  process.env.SHOP_PAYMENT_PROVIDER = "stripe";
  process.env.SHOP_CHECKOUT_ENABLED = "true";
  process.env.STRIPE_SECRET_KEY = "stripe-test-key-placeholder";
  process.env.SHOP_STRIPE_WEBHOOK_SECRET = "whsec_round6";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVED = "true";
  process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE = "round-six-test-attestation";
  process.env.APP_BASE_URL = "https://shop.example";
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990203-AABBCCDD', 1, 'pay@example.com', 'Payer', 'pending', 'unpaid', 'USD', 2000, 0, 0, 2000, 'US', 'round6-pay-order')`,
  ).run();
  const originalFetch = globalThis.fetch;
  const idempotencyKeys = [];
  let sessionCounter = 0;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    let payload;
    if (target.endsWith("/checkout/sessions") && String(init.method ?? "POST") === "POST") {
      sessionCounter += 1;
      idempotencyKeys.push(init.headers?.["Idempotency-Key"]);
      payload = { id: `cs_round6_${sessionCounter}`, url: `https://checkout.stripe.com/test/${sessionCounter}`, expires_at: Math.floor(Date.now() / 1000) + 82800 };
    } else if (target.includes("/expire")) {
      payload = { status: "expired" };
    } else if (target.includes("/checkout/sessions/")) {
      payload = { status: "complete", payment_status: "unpaid", metadata: { orderNumber: "FF-20990203-AABBCCDD" } };
    } else {
      throw new Error(`unexpected test Stripe URL ${target}`);
    }
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const first = await createHostedCheckoutForOrder({ input: { orderNumber: "FF-20990203-AABBCCDD", idempotencyKey: "browser-retry-key" }, user: admin, db });
    assert.equal(first.status, "created");
    db.prepare("UPDATE shop_payments SET expires_at = '2000-01-01 00:00:00' WHERE order_id = (SELECT id FROM shop_orders WHERE order_number = 'FF-20990203-AABBCCDD')").run();
    const second = await createHostedCheckoutForOrder({ input: { orderNumber: "FF-20990203-AABBCCDD", idempotencyKey: "browser-replacement-key" }, user: admin, db });
    assert.equal(second.status, "created");
  } finally {
    globalThis.fetch = originalFetch;
  }
  const attempts = db.prepare("SELECT status, provider_checkout_id, idempotency_key FROM shop_payments WHERE order_id = (SELECT id FROM shop_orders WHERE order_number = 'FF-20990203-AABBCCDD') ORDER BY id").all();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].status, "expired");
  assert.equal(attempts[0].provider_checkout_id, "cs_round6_1");
  assert.equal(attempts[1].provider_checkout_id, "cs_round6_2");
  assert.notEqual(attempts[0].idempotency_key, attempts[1].idempotency_key);
  assert.equal(idempotencyKeys.length, 2);
  assert.notEqual(idempotencyKeys[0], idempotencyKeys[1]);
  assert.equal(new Set(idempotencyKeys).size, 2);
  assert.match(idempotencyKeys[0], /browser-retry-key/);
  assert.match(idempotencyKeys[1], /browser-replacement-key/);
  assert.equal(
    db.prepare("SELECT payment_status FROM shop_orders WHERE order_number = 'FF-20990203-AABBCCDD'").get().payment_status,
    "pending",
  );

  // Stripe payment-intent failure parsing preserves the full intended amount even
  // when amount_received is zero, allowing exact terminal reconciliation.
  const failurePayload = JSON.stringify({
    id: "evt_round6_failure",
    type: "payment_intent.payment_failed",
    data: { object: { id: "pi_round6", amount: 2000, amount_received: 0, currency: "usd", metadata: { orderNumber: "FF-20990203-AABBCCDD" } } },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_round6").update(`${timestamp}.${failurePayload}`, "utf8").digest("hex");
  const failureEvent = await new StripeShopPaymentProvider().verifyWebhook(failurePayload, `t=${timestamp},v1=${signature}`);
  assert.equal(failureEvent.amountMinor, 2000);
  assert.equal(failureEvent.providerPaymentId, "pi_round6");
  const terminalOrder = db.prepare("SELECT id, payment_status FROM shop_orders WHERE order_number = 'FF-20990203-AABBCCDD'").get();
  const terminalResult = recordVerifiedCheckoutTerminalEvent({
    orderId: terminalOrder.id,
    event: { ...failureEvent, providerCheckoutId: "cs_round6_2" },
    terminalStatus: "failed",
    db,
  });
  assert.equal(terminalResult.replay, false);
  assert.equal(db.prepare("SELECT payment_status FROM shop_orders WHERE id = ?").get(terminalOrder.id).payment_status, "failed");
  assert.equal(
    db.prepare("SELECT status FROM shop_payments WHERE provider_checkout_id = 'cs_round6_2'").get().status,
    "failed",
  );
  assert.equal(
    db.prepare("SELECT status FROM shop_payments WHERE provider_checkout_id = 'cs_round6_1'").get().status,
    "expired",
  );

  delete process.env.SHOP_PAYMENT_PROVIDER;
  delete process.env.SHOP_CHECKOUT_ENABLED;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.SHOP_STRIPE_WEBHOOK_SECRET;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVED;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE;
  delete process.env.APP_BASE_URL;
});

import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");
const dbPath = process.env.FRAGFORGE_DB_PATH;
if (!dbPath) throw new Error("FRAGFORGE_DB_PATH is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createSession } = require(path.join(compiledDir, "lib/auth.js"));
const { createPricingRule, calculateProductPrice } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { publicDestinationForProduct } = require(path.join(compiledDir, "lib/shop/storefront.js"));
const { createCommunityPost, getPublicCommunityPost, listPublicCommunityPosts } = require(path.join(compiledDir, "lib/shop/content.js"));
const { createShippingZone, createShippingRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { recordVerifiedRefundEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { publicApiError } = require(path.join(compiledDir, "lib/shop/public-api.js"));

const admin = {
  id: 1,
  email: "owner@example.com",
  username: "owner",
  pro: 1,
  role: "owner",
  avatar: null,
  bio: "",
};

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

test("round-3 session, file permission, community, variant-delivery and cumulative-refund regressions", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run(
    "owner@example.com",
    "owner",
    "test-only",
  );

  // Database artifacts are owner-only and independent of a permissive umask.
  assert.equal(statSync(dbPath).mode & 0o777, 0o600);
  assert.equal(statSync(path.dirname(dbPath)).mode & 0o777, 0o700);

  // Bearer tokens returned to clients are never persisted verbatim.
  process.env.SHOP_SESSION_SECRET = randomBytes(32).toString("hex");
  const session = createSession(1);
  const digest = createHmac("sha256", Buffer.from(process.env.SHOP_SESSION_SECRET, "utf8"))
    .update(`fragforge-session:${session.token}`)
    .digest("hex");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE token = ?").get(session.token).count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE token = ?").get(digest).count, 1);

  // Public errors expose allowlisted domain states only. Internal JavaScript
  // failures are generic 500s; supplier-delivery truth is a controlled conflict.
  const originalConsoleError = console.error;
  console.error = () => {};
  let internalFailure;
  try {
    internalFailure = publicApiError(new Error("Cannot read properties of undefined (reading 'secret')"));
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(internalFailure.status, 500);
  assert.equal((await internalFailure.json()).error, "The shop service is temporarily unavailable");
  const pricingConflict = publicApiError(new Error("Supplier shipping to US has not been verified for product 9"));
  assert.equal(pricingConflict.status, 409);
  assert.equal((await pricingConflict.json()).error, "Product pricing or delivery is not currently publicly available");

  // Community collector discussion may discuss market cost and include a normal
  // link. It is inserted only after community-specific safety validation and
  // serialization no longer applies the commerce catalog free-text scanner.
  const postId = createCommunityPost(
    {
      title: "Collector pricing discussion",
      body: "What is the cost of this figure in the collector market? A normal reference link: https://example.com/guide",
    },
    admin,
    db,
  );
  assert.equal(getPublicCommunityPost(postId, db)?.title, "Collector pricing discussion");
  assert.equal(listPublicCommunityPosts({ db }).some((post) => post.id === postId), true);
  assert.throws(
    () => createCommunityPost({ title: "Unsafe post", body: "<script>alert(1)</script>" }, admin, db),
    /unsafe active content/,
  );

  createPricingRule(
    {
      productId: null,
      profitType: "fixed",
      fixedProfitMinor: 500,
      minimumProfitMinor: 0,
      roundingIncrementMinor: 1,
      roundingMode: "none",
      targetCurrency: "USD",
      active: true,
    },
    admin.id,
    db,
  );

  // A generic product-level supply row has verified US destination evidence,
  // while exact variant rows intentionally do not. Public delivery truth must
  // follow the exact row selected by checkout rather than any row on product.
  const { productId } = createManualProductDraft(
    {
      title: "Variant Delivery Truth Diecast",
      description: "Variant delivery test record",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Verified Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567892.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      destinations: [{ countryCode: "US", shippingCostMinor: 200, currency: "USD", deliveryMinDays: 10, deliveryMaxDays: 20, notes: "parent verification" }],
      verificationNotes: "variant delivery test verification",
      images: [{ url: "/uploads/products/test.jpg", alt: "Variant delivery diecast" }],
      variants: [
        { sku: "VAR-EXACT", name: "Exact", supplierVariantId: "exact", attributes: {}, stockStatus: "in_stock", supplierCostMinor: 900, supplierShippingMinor: 150 },
        { sku: "VAR-FALLBACK", name: "Fallback", supplierVariantId: "fallback", attributes: {}, stockStatus: "in_stock" },
      ],
    },
    admin,
    db,
  );
  publish(productId, db);
  const zoneId = createShippingZone({ name: "Round three US zone", countryCodes: ["US"] }, admin, db);
  createShippingRate({ zoneId, name: "Standard", priceMinor: 500, currency: "USD", minDeliveryDays: 10, maxDeliveryDays: 20 }, admin, db);
  const variant = db.prepare("SELECT id FROM shop_product_variants WHERE product_id = ? AND sku = 'VAR-EXACT'").get(productId);
  const destination = publicDestinationForProduct(productId, "US", "USD", db);
  assert.equal(destination.productDeliveryStatus, "partially_verified");
  assert.equal(destination.deliveryEstimate, null);
  assert.equal(destination.variantDelivery[String(variant.id)].status, "unverified");
  const fallbackVariant = db.prepare("SELECT id FROM shop_product_variants WHERE product_id = ? AND sku = 'VAR-FALLBACK'").get(productId);
  assert.equal(destination.variantDelivery[String(fallbackVariant.id)].status, "verified");
  assert.throws(
    () => calculateProductPrice({ productId, variantId: variant.id, destinationCountryCode: "US", db }),
    /has not been verified/,
  );

  // Refund state is cumulative across distinct provider-verified events.
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency,
       subtotal_minor, shipping_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20260101-ROUND3', 1, 'customer@example.com', 'Customer', 'paid', 'paid', 'USD', 900, 100, 1000, 'US', 'round3-order')`,
  ).run();
  const order = db.prepare("SELECT id, order_number FROM shop_orders WHERE order_number = 'FF-20260101-ROUND3'").get();
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode)
     VALUES (?, 'testprovider', 'paid', 1000, 'USD', 'checkout-round3', 'payment-round3', 'round3-payment', 0)`,
  ).run(order.id);
  const refundEvent = (id, amount) => ({
    provider: "testprovider",
    providerEventId: id,
    providerPaymentId: "payment-round3",
    providerCheckoutId: "checkout-round3",
    orderNumber: order.order_number,
    type: "refund.created",
    amountMinor: amount,
    currency: "USD",
    rawPayloadJson: JSON.stringify({ test: true }),
  });
  assert.equal(recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("refund-one", 400), providerCumulativeRefundedMinor: 400, db }).refundState, "partially_refunded");
  assert.equal(recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("refund-two", 600), providerCumulativeRefundedMinor: 1000, db }).refundState, "refunded");
  const payment = db.prepare("SELECT status, refunded_minor FROM shop_payments WHERE order_id = ?").get(order.id);
  assert.deepEqual({ status: payment.status, refundedMinor: payment.refunded_minor }, { status: "refunded", refundedMinor: 1000 });
  assert.equal(recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("refund-two", 600), providerCumulativeRefundedMinor: 1000, db }).replay, true);
});

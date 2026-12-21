import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { saveWishlistItem, listWishlistProducts, saveCompareItem, listCompareProducts } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createShippingZone, createShippingRate, setFxRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { publicLocalization } = require(path.join(compiledDir, "lib/shop/storefront.js"));
const { createCommunityPost, createCommunityComment } = require(path.join(compiledDir, "lib/shop/content.js"));
const { listCommunityPostsAdmin, listCommunityCommentsAdmin, listCommunityUsersAdmin } = require(path.join(compiledDir, "lib/shop/dashboard.js"));
const { recordVerifiedRefundEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { publicApiError } = require(path.join(compiledDir, "lib/shop/public-api.js"));
const { isApprovedAliExpressGateway } = require(path.join(compiledDir, "lib/suppliers/aliexpress.js"));
const { sendDueEmails } = require(path.join(compiledDir, "lib/shop/email.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };
const member = { id: 2, email: "member@example.com", username: "member", pro: 0, role: "member", avatar: null, bio: "" };

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

function createProduct(title, db) {
  const { productId } = createManualProductDraft(
    {
      title,
      description: "Round four verified test record",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Verified Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567893.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      destinations: [{ countryCode: "US", shippingCostMinor: 200, currency: "USD", deliveryMinDays: 10, deliveryMaxDays: 20, notes: "test verification" }],
      verificationNotes: "round four test verification",
      images: [{ url: "/uploads/products/test.jpg", alt: title }],
      variants: [],
    },
    admin,
    db,
  );
  return productId;
}

test("round-4 privacy, identity, approval, gateway, moderation and refund regressions", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (2, ?, ?, ?, 'member', 0)").run("member@example.com", "member", "test-only");

  // The AliExpress credential bundle may be posted only to exact approved HTTPS official endpoints.
  assert.equal(isApprovedAliExpressGateway("https://gw.api.taobao.com/router/rest"), true);
  assert.equal(isApprovedAliExpressGateway("https://api-sg.aliexpress.com/sync"), true);
  for (const bad of [
    "http://gw.api.taobao.com/router/rest",
    "https://gw.api.taobao.com.evil.example/router/rest",
    "https://gw.api.taobao.com/router/rest?probe=1",
    "https://user:pass@gw.api.taobao.com/router/rest",
    "https://api-sg.aliexpress.com/sync/lookalike",
  ]) {
    assert.equal(isApprovedAliExpressGateway(bad), false, bad);
  }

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
  // One active customer selling currency is enforced so price sorting never compares LKR and USD minor units numerically.
  assert.throws(
    () => createPricingRule({ productId: null, profitType: "fixed", fixedProfitMinor: 100, targetCurrency: "LKR", active: true }, admin.id, db),
    /one selling currency/,
  );

  const productId = createProduct("Round Four Diecast", db);
  publish(productId, db);

  // Authenticated wishlist/compare rows are account-owned only. Even if the caller
  // still presents the pre-login anonymous token, new rows are never addressable by it.
  saveWishlistItem({ userId: member.id, anonymousToken: "retained-anonymous-token", productId, db });
  saveCompareItem({ userId: member.id, anonymousToken: "retained-anonymous-token", productId, db });
  assert.equal(listWishlistProducts({ userId: member.id, db }).some((product) => product.id === productId), true);
  assert.equal(listCompareProducts({ userId: member.id, db }).some((product) => product.id === productId), true);
  assert.equal(listWishlistProducts({ anonymousToken: "retained-anonymous-token", db }).length, 0);
  assert.equal(listCompareProducts({ anonymousToken: "retained-anonymous-token", db }).length, 0);
  assert.equal(db.prepare("SELECT anonymous_token AS token FROM shop_wishlist_items WHERE user_id = ?").get(member.id).token, null);
  assert.equal(db.prepare("SELECT anonymous_token AS token FROM shop_compare_items WHERE user_id = ?").get(member.id).token, null);

  // The unpublished state is not approval evidence and cannot be entered directly
  // from pending_approval; legacy unpublished rows still require an approval audit event.
  const gatedProductId = createProduct("Approval Gate Diecast", db);
  transitionProductStatus({ productId: gatedProductId, action: "rights_verified", actor: admin, db });
  transitionProductStatus({ productId: gatedProductId, action: "authenticity_verified", actor: admin, db });
  assert.throws(
    () => transitionProductStatus({ productId: gatedProductId, action: "unpublished", actor: admin, db }),
    /Only published products can be unpublished/,
  );
  db.prepare("UPDATE shop_products SET status = 'unpublished' WHERE id = ?").run(gatedProductId);
  assert.throws(
    () => transitionProductStatus({ productId: gatedProductId, action: "published", actor: admin, db }),
    /recorded product approval decision/,
  );
  transitionProductStatus({ productId: gatedProductId, action: "approved", actor: admin, db });
  transitionProductStatus({ productId: gatedProductId, action: "published", actor: admin, db });

  // Customer-facing shipping text rejects supplier/economics paste-in at input time.
  assert.throws(
    () => createShippingZone({ name: "AliExpress supplier cost zone", countryCodes: ["US"] }, admin, db),
    /supplier marketplace|supplier economics|pricing/,
  );
  const zoneId = createShippingZone({ name: "Round four US zone", countryCodes: ["US"], importDutyNotice: "Import duties and taxes may be payable by the recipient." }, admin, db);
  assert.throws(
    () => createShippingRate({ zoneId, name: "supplier profit rate", priceMinor: 500, currency: "USD" }, admin, db),
    /pricing or supplier economics/,
  );

  setFxRate({ baseCurrency: "USD", targetCurrency: "LKR", rate: "300", source: "round four test fixture", fetchedAt: new Date().toISOString() }, admin, db);
  const localization = publicLocalization({ countryCode: "US", currency: "USD" }, db);
  assert.equal(Object.hasOwn(localization.fxRates[0], "source"), false);
  assert.equal(Object.hasOwn(localization.fxRates[0], "fetchedAt"), false);

  // Legacy poisoned rows cannot silently become public: serialization fails closed.
  // Acme Toys has no generic supplier keyword, so this specifically proves exact
  // configured supplier names are checked at the public boundary too.
  db.prepare("INSERT INTO shop_suppliers (name, supplier_type) VALUES ('Acme Toys', 'manual')").run();
  const badZone = db.prepare("INSERT INTO shop_shipping_zones (name, description, import_duty_notice) VALUES (?, '', '')").run("Acme Toys zone");
  db.prepare("INSERT INTO shop_shipping_zone_countries (zone_id, country_code) VALUES (?, 'GB')").run(Number(badZone.lastInsertRowid));
  assert.throws(() => publicLocalization({ countryCode: "GB", currency: "USD" }, db), /configured supplier name|Unsafe public commerce text/);

  // Controlled public validation errors are 4xx rather than generic internal 500s.
  for (const [message, status] of [
    ["Product is not publicly available", 404],
    ["Unsupported country selection", 400],
    ["Unsupported currency selection", 400],
    ["Compare up to four products at a time", 400],
  ]) {
    const response = publicApiError(new Error(message));
    assert.equal(response.status, status, message);
  }

  // Full moderation lists include unreported posts/comments/users.
  const postId = createCommunityPost({ title: "Round four community post", body: "A collector discussion post." }, member, db);
  createCommunityComment({ postId, body: "A collector discussion comment.", actor: member, db });
  assert.equal(listCommunityPostsAdmin(admin, db).some((post) => post.id === postId), true);
  assert.equal(listCommunityCommentsAdmin(admin, db).some((comment) => comment.postId === postId), true);
  assert.equal(listCommunityUsersAdmin(admin, db).some((user) => user.id === member.id), true);

  // Provider-confirmed cumulative refund state is authoritative; webhook amounts are not blindly summed.
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency,
       subtotal_minor, shipping_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20260101-ROUND4', 2, 'customer@example.com', 'Customer', 'paid', 'paid', 'USD', 900, 100, 1000, 'US', 'round4-order')`,
  ).run();
  const order = db.prepare("SELECT id, order_number FROM shop_orders WHERE order_number = 'FF-20260101-ROUND4'").get();
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, provider_payment_id, idempotency_key, live_mode)
     VALUES (?, 'testprovider', 'paid', 1000, 'USD', 'checkout-round4', 'payment-round4', 'round4-payment', 0)`,
  ).run(order.id);
  const refundEvent = (id, amount) => ({
    provider: "testprovider",
    providerEventId: id,
    providerPaymentId: "payment-round4",
    providerCheckoutId: "checkout-round4",
    providerRefundId: `refund-object-${id}`,
    orderNumber: order.order_number,
    type: "refund.created",
    amountMinor: amount,
    currency: "USD",
    rawPayloadJson: JSON.stringify({ test: true }),
  });
  const first = recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("one", 400), providerCumulativeRefundedMinor: 700, db });
  assert.equal(first.refundState, "partially_refunded");
  assert.equal(db.prepare("SELECT refunded_minor AS refunded FROM shop_payments WHERE order_id = ?").get(order.id).refunded, 700);
  assert.throws(
    () => recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("decreasing", 100), providerCumulativeRefundedMinor: 650, db }),
    /decreased|manual reconciliation/,
  );
  const second = recordVerifiedRefundEvent({ orderId: order.id, event: refundEvent("two", 300), providerCumulativeRefundedMinor: 1000, db });
  assert.equal(second.refundState, "refunded");

  // Rows disabled only because email configuration was absent are automatically
  // recovered once configuration exists; the provider call itself is mocked here.
  db.prepare(
    `INSERT INTO shop_email_outbox (email_type, recipient, subject, body_text, idempotency_key, status, error)
     VALUES ('customer_order_confirmation', 'customer@example.com', 'Test', 'Test body', 'round4-email', 'disabled', 'Missing email configuration: RESEND_API_KEY, ORDERS_FROM_EMAIL')`,
  ).run();
  process.env.RESEND_API_KEY = "test-only-not-a-real-resend-key";
  process.env.ORDERS_FROM_EMAIL = "orders@example.com";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ id: "resend-test-message" }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const result = await sendDueEmails(10, db);
    assert.ok(result.sent >= 1);
    assert.equal(db.prepare("SELECT status FROM shop_email_outbox WHERE idempotency_key = 'round4-email'").get().status, "sent");
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ORDERS_FROM_EMAIL;
  }
});

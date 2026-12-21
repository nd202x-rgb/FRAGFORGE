import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { activeSellingCurrency, createPricingRule, latestPublicPrice } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { addCartItem, getCartDTO, getOrCreateCart } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createShippingZone } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { listPublicCountries, publicDestinationForProduct } = require(path.join(compiledDir, "lib/shop/storefront.js"));
const { updateSupplier } = require(path.join(compiledDir, "lib/shop/suppliers.js"));
const { transitionOrderStatus } = require(path.join(compiledDir, "lib/shop/orders.js"));
const { structuralPublicUrlIssue } = require(path.join(compiledDir, "lib/shop/privacy.js"));
const { assertNoPrivateFields } = require(path.join(compiledDir, "lib/shop/dto.js"));
const { listProductApprovalQueue } = require(path.join(compiledDir, "lib/shop/admin.js"));
const { getPaymentProvider } = require(path.join(compiledDir, "lib/shop/payments/index.js"));
const { verifyStripeWebhook } = require(path.join(compiledDir, "lib/stripe.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

test("round-5 supplier safety, canonical currency, destination truth, URL privacy and payment lifecycle guards", () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");

  // A configurable non-USD selling currency is canonical: no inverse LKR->USD
  // conversion is needed merely to cart a product priced in LKR.
  createPricingRule(
    {
      productId: null,
      profitType: "fixed",
      fixedProfitMinor: 500,
      minimumProfitMinor: 0,
      roundingIncrementMinor: 1,
      roundingMode: "none",
      targetCurrency: "LKR",
      active: true,
    },
    admin.id,
    db,
  );
  assert.equal(activeSellingCurrency(db), "LKR");
  const { productId } = createManualProductDraft(
    {
      title: "Round Five LKR Diecast",
      description: "Round five verified test record",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Round Five Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567894.html",
      supplierCostMinor: 100000,
      supplierShippingMinor: 20000,
      costCurrency: "LKR",
      availabilityState: "available",
      shipsTo: ["US"],
      destinations: [{ countryCode: "US", shippingCostMinor: 20000, currency: "LKR", deliveryMinDays: 10, deliveryMaxDays: 20, notes: "test verification" }],
      verificationNotes: "round five test verification",
      images: [{ url: "/uploads/products/test.jpg", alt: "test" }],
      variants: [],
    },
    admin,
    db,
  );
  publish(productId, db);
  assert.deepEqual(latestPublicPrice(productId, null, db), { amountMinor: 120500, currency: "LKR" });
  const cart = getOrCreateCart({ userId: 1, currency: "USD", db });
  assert.equal(cart.currency, "LKR");
  addCartItem({ cartId: cart.id, productId, quantity: 1, db });
  const cartDto = getCartDTO(cart.id, db);
  assert.equal(cartDto.items.length, 1);
  assert.equal(cartDto.items[0].unitPrice.currency, "LKR");
  assert.equal(cartDto.unavailableItems.length, 0);

  // Zone membership without an active customer rate is explicit non-support,
  // never a delivery/serviceability implication.
  createShippingZone({ name: "Round five zone", countryCodes: ["US"] }, admin, db);
  const us = listPublicCountries(db).find((country) => country.code === "US");
  assert.equal(Boolean(us.zoneName), true);
  assert.equal(us.supported, false);
  assert.equal(us.shippingRates.length, 0);
  const destination = publicDestinationForProduct(productId, "US", "LKR", db);
  assert.equal(destination.zoneStatus, "unsupported");
  assert.equal(destination.productDeliveryStatus, "unsupported");
  assert.match(destination.message, /no active customer shipping rate/);

  // URLs are parsed and scanned rather than blanket-exempted because their key is url.
  for (const bad of [
    "https://user:pass@cdn.example/image.jpg",
    "https://cdn.example/image.jpg?supplierCostMinor=100&profitMinor=50",
    "https://www.aliexpress.com/image.jpg",
  ]) {
    assert.notEqual(structuralPublicUrlIssue(bad), null, bad);
    assert.throws(() => assertNoPrivateFields({ imageUrl: bad }, "payload", true), /Unsafe public commerce URL/);
  }
  assert.equal(structuralPublicUrlIssue("https://cdn.example/image.jpg?width=800"), null);
  assert.equal(structuralPublicUrlIssue("https://checkout.stripe.com/c/pay/cs_test_example#providerfragment"), null);
  assert.notEqual(structuralPublicUrlIssue("https://cdn.example/image.jpg#profitMinor=50"), null);
  assert.equal(structuralPublicUrlIssue("/uploads/products/valid-image.jpg"), null);

  // Approval queue rows are plain objects safe for Next Client Component serialization.
  const pending = createManualProductDraft(
    {
      title: "Round Five Pending",
      description: "pending test",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Round Five Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567895.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 100,
      costCurrency: "LKR",
      availabilityState: "available",
      shipsTo: [],
      verificationNotes: "test verification",
      images: [],
      variants: [],
    },
    admin,
    db,
  );
  assert.ok(pending.productId);
  const queueRow = listProductApprovalQueue(admin, db)[0];
  assert.equal(Object.getPrototypeOf(queueRow), Object.prototype);

  // Supplier deactivation filters all purchasing/pricing paths and revalidates
  // affected published products instead of being a cosmetic dashboard label.
  const supplier = db.prepare("SELECT id FROM shop_suppliers WHERE name = 'Round Five Supplier' LIMIT 1").get();
  updateSupplier(
    supplier.id,
    { name: "Round Five Supplier", supplierType: "manual", url: null, notes: "", isActive: false },
    admin,
    db,
  );
  assert.equal(latestPublicPrice(productId, null, db), null);
  assert.equal(db.prepare("SELECT status FROM shop_products WHERE id = ?").get(productId).status, "unpublished");
  const afterDeactivateCart = getCartDTO(cart.id, db);
  assert.equal(afterDeactivateCart.items.length, 0);
  assert.ok(afterDeactivateCart.unavailableItems.length > 0);

  // Paid cancellation cannot leave a customer charged; the direct state-machine
  // boundary fails closed even before transition validation.
  db.prepare(
    `INSERT INTO shop_orders (
      order_number, user_id, customer_email, customer_name, status, payment_status,
      currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key
    ) VALUES ('FF-20990101-ROUND5AA', 1, 'customer@example.com', 'Customer', 'confirmed', 'paid', 'LKR', 100, 0, 0, 100, 'US', 'round5-paid-order')`,
  ).run();
  const paidOrder = db.prepare("SELECT id FROM shop_orders WHERE order_number = 'FF-20990101-ROUND5AA'").get();
  assert.throws(
    () => transitionOrderStatus({ orderId: paidOrder.id, status: "cancelled", actor: admin, db }),
    /remains charged|verified refund/,
  );

  // The Stripe commerce adapter is concrete but remains inert without explicit
  // approval evidence and all server-only credentials.
  process.env.SHOP_PAYMENT_PROVIDER = "stripe";
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVED;
  delete process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE;
  delete process.env.SHOP_STRIPE_WEBHOOK_SECRET;
  const stripeProvider = getPaymentProvider();
  assert.equal(stripeProvider.name, "stripe");
  assert.equal(stripeProvider.isEnabled(), false);
  delete process.env.SHOP_PAYMENT_PROVIDER;

  // Stripe webhook signatures use timestamped HMAC verification.
  const secret = "whsec_test_round_five";
  const payload = JSON.stringify({ id: "evt_round5", type: "checkout.session.expired", data: { object: {} } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${payload}`, "utf8").digest("hex");
  const parsed = verifyStripeWebhook(payload, `t=${timestamp},v1=${signature}`, secret);
  assert.equal(parsed.id, "evt_round5");
  assert.throws(() => verifyStripeWebhook(payload, `t=${timestamp},v1=${"0".repeat(64)}`, secret), /signature mismatch/);
});

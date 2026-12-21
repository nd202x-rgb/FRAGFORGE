import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule, calculateProductPrice } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { getOrCreateCart, addCartItem, mergeCarts } = require(path.join(compiledDir, "lib/shop/cart.js"));
const {
  createOrderFromCart,
  calculateCheckoutQuote,
  assertCheckoutQuoteMatches,
  transitionOrderStatus,
} = require(path.join(compiledDir, "lib/shop/orders.js"));
const { createShippingZone, createShippingRate, updateShippingZone, updateShippingRate, upsertShippingCountry } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { listSupplyRecords, updateSupplyRecord, upsertSupplyDestination } = require(path.join(compiledDir, "lib/shop/suppliers.js"));
const { recordVerifiedPaidEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));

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
  transitionProductStatus({ productId, action: "rights_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "authenticity_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "approved", actor: admin, db });
  transitionProductStatus({ productId, action: "published", actor: admin, db });
}

test("round-2 privacy, verified economics, variant, merge, payment binding, delivery and quote regressions", () => {
  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@example.com",
    "owner",
    "test-only",
  );

  createPricingRule(
    {
      productId: null,
      profitType: "fixed",
      fixedProfitMinor: 700,
      minimumProfitMinor: 0,
      roundingIncrementMinor: 1,
      roundingMode: "none",
      targetCurrency: "USD",
      active: true,
    },
    admin.id,
    db,
  );

  // Structurally incomplete pricing rules are rejected at validation time.
  for (const invalid of [
    { profitType: "percentage", targetCurrency: "USD" },
    { profitType: "fixed", targetCurrency: "USD" },
    { profitType: "custom", targetCurrency: "USD" },
  ]) {
    assert.throws(() => createPricingRule(invalid, admin.id, db), /required for/);
  }

  // Customer-visible pasted copy cannot smuggle supplier URLs or economics.
  for (const badDescription of [
    "See https://www.aliexpress.com/item/1234567890.html for details",
    "supplier cost $8 and internal margin notes",
  ]) {
    assert.throws(
      () =>
        createManualProductDraft(
          {
            title: `Unsafe Copy ${badDescription.length}`,
            description: badDescription,
            categorySlug: "diecast-model-cars",
            categoryName: "Diecast Cars",
            supplierName: "Verified Supplier",
            supplierProductUrl: "https://www.aliexpress.com/item/1234567890.html",
            supplierCostMinor: 1000,
            supplierShippingMinor: 200,
            costCurrency: "USD",
            shipsTo: ["US"],
            verificationNotes: "test verification",
          },
          admin,
          db,
        ),
      /must not contain/,
    );
  }

  const { productId } = createManualProductDraft(
    {
      title: "Round Two Diecast",
      description: "Manually verified collectible description",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Verified Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567890.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      otherCostMinor: 100,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      deliveryMinDays: 10,
      deliveryMaxDays: 20,
      destinations: [{ countryCode: "US", shippingCostMinor: 350, currency: "USD", deliveryMinDays: 10, deliveryMaxDays: 20, notes: "test destination verification" }],
      verificationNotes: "test verification",
      images: [{ url: "/uploads/products/test.jpg", alt: "Round two diecast" }],
      specifications: [{ name: "Scale", value: "1:64" }],
    },
    admin,
    db,
  );
  publish(productId, db);

  const zoneId = createShippingZone({ name: "Round two US zone", importDutyNotice: "Duties may apply.", countryCodes: ["US"] }, admin, db);
  const shippingRateId = createShippingRate({ zoneId, name: "Standard", minDeliveryDays: 10, maxDeliveryDays: 20, priceMinor: 500, currency: "USD" }, admin, db);
  assert.throws(
    () => createShippingZone({ name: "Invalid country zone", countryCodes: ["ZZ"] }, admin, db),
    /not in the active country directory/,
  );
  upsertShippingCountry({ code: "NZ", name: "New Zealand", region: "Oceania", isActive: true }, admin, db);

  const cart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  addCartItem({ cartId: cart.id, productId, quantity: 1, db });
  updateShippingZone(zoneId, { name: "Round two US zone", importDutyNotice: "Duties may apply.", countryCodes: ["US"], active: false }, admin, db);
  assert.throws(() => calculateCheckoutQuote({ cartId: cart.id, userId: admin.id, countryCode: "US", db }), /not currently supported|No active shipping rate/);
  updateShippingZone(zoneId, { name: "Round two US zone", importDutyNotice: "Duties may apply.", countryCodes: ["US"], active: true }, admin, db);
  updateShippingRate(shippingRateId, { zoneId, name: "Standard", minDeliveryDays: 10, maxDeliveryDays: 20, priceMinor: 500, currency: "USD", active: false }, admin, db);
  assert.throws(() => calculateCheckoutQuote({ cartId: cart.id, userId: admin.id, countryCode: "US", db }), /not currently supported|No active shipping rate/);
  updateShippingRate(shippingRateId, { zoneId, name: "Standard", minDeliveryDays: 10, maxDeliveryDays: 20, priceMinor: 500, currency: "USD", active: true }, admin, db);
  const quote = calculateCheckoutQuote({ cartId: cart.id, userId: admin.id, countryCode: "US", db });
  // cost 1000 + destination supplier shipping 350 + other 100 + fixed profit 700.
  assert.equal(quote.subtotal.amountMinor, 2150);
  assert.equal(quote.shipping.amountMinor, 500);
  assert.equal(quote.total.amountMinor, 2650);
  assert.equal(quote.currency, "USD");
  assert.doesNotThrow(() =>
    assertCheckoutQuoteMatches({ cartId: cart.id, userId: admin.id, countryCode: "US", quoteHash: quote.quoteHash, db }),
  );
  assert.throws(
    () => assertCheckoutQuoteMatches({ cartId: cart.id, userId: admin.id, countryCode: "US", quoteHash: "0".repeat(64), db }),
    /totals changed after review/,
  );

  const order = createOrderFromCart(
    {
      cartId: cart.id,
      userId: admin.id,
      customerEmail: "customer@example.com",
      customerName: "Test Customer",
      shippingAddress: {
        fullName: "Test Customer",
        line1: "1 Test Street",
        city: "Austin",
        countryCode: "US",
      },
      idempotencyKey: "round-two-order",
      quoteHash: quote.quoteHash,
    },
    db,
  );
  const supplierPlan = db.prepare("SELECT purchase_cost_minor, shipping_cost_minor, other_cost_minor, destination_country_code FROM shop_supplier_orders WHERE order_id = ?").get(order.orderId);
  assert.deepEqual(
    {
      purchase_cost_minor: supplierPlan.purchase_cost_minor,
      shipping_cost_minor: supplierPlan.shipping_cost_minor,
      other_cost_minor: supplierPlan.other_cost_minor,
      destination_country_code: supplierPlan.destination_country_code,
    },
    { purchase_cost_minor: 1000, shipping_cost_minor: 350, other_cost_minor: 100, destination_country_code: "US" },
  );

  const supply = listSupplyRecords(admin, db).find((row) => row.productId === productId && row.variantId === null);
  assert.ok(supply);

  // Unverifying a destination overwrites the old verification instead of
  // preserving it, and checkout pricing immediately fails closed.
  upsertSupplyDestination(supply.id, { countryCode: "US", shippingCostMinor: 999, currency: "USD", notes: "retracted test fact", verified: false }, admin, db);
  assert.equal(
    db.prepare("SELECT verified_at FROM shop_product_supply_destinations WHERE supply_id = ? AND country_code = 'US'").get(supply.id).verified_at,
    null,
  );
  assert.throws(() => calculateProductPrice({ productId, destinationCountryCode: "US", db }), /has not been verified/);

  // The ships-to editor synchronizes the authoritative destination table:
  // removing a country really removes destination pricing/support.
  updateSupplyRecord(
    supply.id,
    {
      supplierProductUrl: supply.supplierProductUrl,
      supplierItemId: supply.supplierItemId,
      costMinor: supply.costMinor,
      shippingCostMinor: supply.shippingCostMinor,
      otherCostMinor: supply.otherCostMinor,
      costCurrency: supply.costCurrency,
      availabilityState: supply.availabilityState,
      stockQuantity: supply.stockQuantity,
      shipsTo: [],
      deliveryMinDays: supply.deliveryMinDays,
      deliveryMaxDays: supply.deliveryMaxDays,
      verificationNotes: "remove US support test",
      markVerified: true,
    },
    admin,
    db,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_product_supply_destinations WHERE supply_id = ?").get(supply.id).count, 0);
  assert.throws(() => calculateProductPrice({ productId, destinationCountryCode: "US", db }), /has not been verified/);

  // Null-variant cart rows merge explicitly; SQLite NULL uniqueness semantics
  // cannot be relied upon through a normal ON CONFLICT upsert.
  const anonymousCart = getOrCreateCart({ currency: "USD", db });
  const userCart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  addCartItem({ cartId: anonymousCart.id, productId, quantity: 1, db });
  addCartItem({ cartId: userCart.id, productId, quantity: 1, db });
  assert.doesNotThrow(() => mergeCarts(db, anonymousCart.token, userCart.id));
  assert.equal(
    db.prepare("SELECT quantity FROM shop_cart_items WHERE cart_id = ? AND product_id = ? AND variant_id IS NULL").get(userCart.id, productId).quantity,
    2,
  );

  // Exact variant economics never cross-contaminate another variant. If only
  // variant A has exact supply data, variant B is unpriced rather than using A.
  const { productId: variantProductId } = createManualProductDraft(
    {
      title: "Variant Economics Diecast",
      description: "Variant test record",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Verified Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1234567891.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      verificationNotes: "variant test verification",
      images: [{ url: "/uploads/products/test.jpg", alt: "Variant diecast" }],
      variants: [
        { sku: "VAR-A", name: "A", supplierVariantId: "a", attributes: { color: "red" }, stockStatus: "in_stock", supplierCostMinor: 900, supplierShippingMinor: 150 },
        { sku: "VAR-B", name: "B", supplierVariantId: "b", attributes: { color: "blue" }, stockStatus: "in_stock" },
      ],
    },
    admin,
    db,
  );
  const variants = db.prepare("SELECT id, sku FROM shop_product_variants WHERE product_id = ? ORDER BY sku").all(variantProductId);
  const variantA = variants.find((row) => row.sku === "VAR-A");
  const variantB = variants.find((row) => row.sku === "VAR-B");
  db.prepare("DELETE FROM shop_product_supply WHERE product_id = ? AND variant_id IS NULL").run(variantProductId);
  assert.doesNotThrow(() => calculateProductPrice({ productId: variantProductId, variantId: variantA.id, db }));
  assert.throws(() => calculateProductPrice({ productId: variantProductId, variantId: variantB.id, db }), /No verified supplier cost record/);

  // Webhook reconciliation binds the exact older provider checkout even when a
  // newer payment attempt row exists; it does not blindly use ORDER BY id DESC.
  db.prepare("UPDATE shop_payments SET provider_checkout_id = ? WHERE order_id = ?").run("older-checkout", order.orderId);
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, provider_checkout_id, checkout_url, idempotency_key, live_mode)
     VALUES (?, 'disabled', 'created', 2650, 'USD', 'newer-checkout', 'https://provider.invalid/newer', 'newer-test-row', 0)`,
  ).run(order.orderId);
  assert.deepEqual(
    recordVerifiedPaidEvent({
      orderId: order.orderId,
      event: {
        provider: "disabled",
        providerEventId: "round-two-payment-event",
        providerPaymentId: "round-two-payment",
        providerCheckoutId: "older-checkout",
        orderNumber: order.orderNumber,
        type: "payment.paid",
        amountMinor: 2650,
        currency: "USD",
        rawPayloadJson: JSON.stringify({ test: true }),
      },
      db,
    }),
    { replay: false },
  );

  // Multi-parcel delivery is all-or-nothing: one delivered parcel plus one
  // in-transit parcel cannot produce a customer-facing delivered order.
  db.prepare(
    `UPDATE shop_supplier_orders SET admin_approved = 1, supplier_order_number = 'SUP-ROUND-2', purchased_at = datetime('now'), status = 'delivered'
     WHERE order_id = ?`,
  ).run(order.orderId);
  db.prepare("UPDATE shop_orders SET payment_status = 'paid', status = 'shipped' WHERE id = ?").run(order.orderId);
  const insertShipment = db.prepare(
    `INSERT INTO shop_shipments (order_id, carrier, tracking_number, status, shipped_at, delivered_at)
     VALUES (?, 'Carrier', ?, ?, datetime('now'), CASE WHEN ? = 'delivered' THEN datetime('now') ELSE NULL END)`,
  );
  insertShipment.run(order.orderId, "TRACK-DELIVERED", "delivered", "delivered");
  insertShipment.run(order.orderId, "TRACK-IN-TRANSIT", "in_transit", "in_transit");
  assert.throws(
    () => transitionOrderStatus({ orderId: order.orderId, status: "delivered", actor: admin, db }),
    /every tracked parcel/,
  );
});

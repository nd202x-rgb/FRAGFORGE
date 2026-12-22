import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { createPricingRule, calculateProductPrice, latestPublicPrice, selectSupplyForProduct } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createShippingZone, createShippingRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { addCartItem, getCartDTO } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { calculateCheckoutQuote, createOrderFromCart, transitionOrderStatus } = require(path.join(compiledDir, "lib/shop/orders.js"));
const { updateSupplyRecord, upsertSupplyDestination, listSupplyDestinations } = require(path.join(compiledDir, "lib/shop/suppliers.js"));
const { decorateCartForStorefront } = require(path.join(compiledDir, "lib/shop/storefront.js"));
const { getAdminOverviewMetrics } = require(path.join(compiledDir, "lib/shop/dashboard.js"));
const { structuralPublicUrlIssue } = require(path.join(compiledDir, "lib/shop/privacy.js"));
const { readBoundedRequestText, HttpBodyError } = require(path.join(compiledDir, "lib/http-body.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };

function publish(productId, db) {
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
}

function orderInputFor(cartId, shippingRateId, suffix) {
  return {
    cartId,
    userId: admin.id,
    customerEmail: "customer@example.com",
    customerName: "Round Seven Customer",
    shippingAddress: {
      fullName: "Round Seven Customer",
      line1: "1 Atomic Stock Lane",
      city: "Austin",
      region: "TX",
      postalCode: "78701",
      countryCode: "US",
      phone: "+10000000000",
    },
    shippingRateId,
    idempotencyKey: `round7-${suffix}`,
  };
}

test("round-7 stock atomicity, exact economics, destination provenance, refund revenue, localized pricing, privacy and bounded webhook bodies", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (id, email, username, password_hash, role, pro) VALUES (1, ?, ?, ?, 'owner', 1)").run("owner@example.com", "owner", "test-only");
  createPricingRule(
    { productId: null, profitType: "fixed", fixedProfitMinor: 500, minimumProfitMinor: 0, roundingIncrementMinor: 1, roundingMode: "none", targetCurrency: "USD", active: true },
    admin.id,
    db,
  );

  const { productId } = createManualProductDraft(
    {
      title: "Round Seven Atomic Stock Car",
      description: "isolated round seven stock test",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      supplierName: "Round Seven Supplier",
      supplierProductUrl: "https://supplier.example/item/round-seven-stock",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      costCurrency: "USD",
      availabilityState: "available",
      stockQuantity: 2,
      shipsTo: ["US"],
      deliveryMinDays: 10,
      deliveryMaxDays: 20,
      verificationNotes: "round seven verification",
      images: [{ url: "/uploads/products/round7-stock.png", alt: "test", rightsStatus: "approved" }],
    },
    admin,
    db,
  );
  publish(productId, db);
  const zoneId = createShippingZone({ name: "Round seven US", importDutyNotice: "Duties may apply.", countryCodes: ["US"] }, admin, db);
  const shippingRateId = createShippingRate({ zoneId, name: "Tracked", priceMinor: 300, currency: "USD" }, admin, db);

  const cartRows = ["round7-cart-a", "round7-cart-b"].map((token) => {
    const result = db.prepare("INSERT INTO shop_carts (token, user_id, currency) VALUES (?, 1, 'USD')").run(token);
    return { token, id: Number(result.lastInsertRowid) };
  });
  for (const cart of cartRows) addCartItem({ cartId: cart.id, productId, variantId: null, quantity: 2, db });
  // Both quotes are reviewed before either order is committed. The first order
  // consumes the finite stock atomically; the second pre-reviewed quote cannot
  // create a duplicate overselling order afterward.
  const inputs = cartRows.map((cart, index) => orderInputFor(cart.id, shippingRateId, index));
  const quotes = inputs.map((input) => calculateCheckoutQuote({ cartId: input.cartId, userId: input.userId, countryCode: "US", shippingRateId, db }));
  const first = createOrderFromCart({ ...inputs[0], quoteHash: quotes[0].quoteHash }, db);
  assert.equal(first.idempotentReplay, false);
  assert.equal(db.prepare("SELECT stock_quantity AS stock FROM shop_product_supply WHERE product_id = ?").get(productId).stock, 2);
  assert.equal(selectSupplyForProduct(db, productId, null).stock_quantity, 0);
  assert.equal(db.prepare("SELECT quantity FROM shop_stock_reservations").get().quantity, 2);
  assert.throws(
    () => createOrderFromCart({ ...inputs[1], quoteHash: quotes[1].quoteHash }, db),
    /Insufficient verified supplier stock/,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_orders").get().count, 1);

  transitionOrderStatus({ orderId: first.orderId, status: "cancelled", actor: admin, db });
  assert.equal(db.prepare("SELECT stock_quantity AS stock FROM shop_product_supply WHERE product_id = ?").get(productId).stock, 2);
  assert.equal(selectSupplyForProduct(db, productId, null).stock_quantity, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_stock_reservations WHERE status = 'active'").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_stock_reservations WHERE status = 'released' AND released_at IS NOT NULL").get().count, 1);
  const secondAfterRelease = createOrderFromCart({ ...inputs[1], quoteHash: quotes[1].quoteHash }, db);
  assert.equal(secondAfterRelease.idempotentReplay, false);

  // Base supplier edits propagate into inherited destination rows atomically.
  const supply = db.prepare("SELECT id FROM shop_product_supply WHERE product_id = ? AND variant_id IS NULL").get(productId);
  const before = db.prepare("SELECT shipping_cost_minor AS shipping, fact_source AS source FROM shop_product_supply_destinations WHERE supply_id = ? AND country_code = 'US'").get(supply.id);
  assert.equal(before.shipping, 200);
  assert.equal(before.source, "inherited");
  updateSupplyRecord(supply.id, {
    supplierProductUrl: "https://supplier.example/item/round-seven-stock",
    costMinor: 1000,
    shippingCostMinor: 500,
    otherCostMinor: 0,
    costCurrency: "USD",
    availabilityState: "available",
    stockQuantity: 4,
    shipsTo: ["US"],
    deliveryMinDays: 11,
    deliveryMaxDays: 21,
    verificationNotes: "base supplier facts changed and re-verified",
    markVerified: true,
  }, admin, db);
  const propagated = listSupplyDestinations(supply.id, admin, db).find((row) => row.countryCode === "US");
  assert.equal(propagated.shippingCostMinor, 500);
  assert.equal(propagated.deliveryMinDays, 11);
  assert.equal(propagated.deliveryMaxDays, 21);
  assert.equal(propagated.factSource, "inherited");

  // An explicitly edited country row is provenance-marked custom and is not
  // overwritten by later base fact propagation.
  upsertSupplyDestination(supply.id, { countryCode: "US", shippingCostMinor: 350, currency: "USD", deliveryMinDays: 15, deliveryMaxDays: 30, notes: "intentional country verification", verified: true }, admin, db);
  updateSupplyRecord(supply.id, {
    supplierProductUrl: "https://supplier.example/item/round-seven-stock",
    costMinor: 1000,
    shippingCostMinor: 600,
    otherCostMinor: 0,
    costCurrency: "USD",
    availabilityState: "available",
    stockQuantity: 4,
    shipsTo: ["US"],
    deliveryMinDays: 12,
    deliveryMaxDays: 22,
    verificationNotes: "second base supplier verification",
    markVerified: true,
  }, admin, db);
  const custom = listSupplyDestinations(supply.id, admin, db).find((row) => row.countryCode === "US");
  assert.equal(custom.factSource, "custom");
  assert.equal(custom.shippingCostMinor, 350);
  assert.equal(custom.deliveryMinDays, 15);

  // Cart/storefront decoration uses the verified exact destination economics,
  // eliminating a hidden difference between the displayed customer unit price
  // and the checkout calculation for the same selected destination.
  const localizedCartInsert = db.prepare("INSERT INTO shop_carts (token, user_id, currency) VALUES ('round7-localized-cart', 1, 'USD')").run();
  addCartItem({ cartId: Number(localizedCartInsert.lastInsertRowid), productId, variantId: null, quantity: 1, db });
  const canonicalCart = getCartDTO(Number(localizedCartInsert.lastInsertRowid), db);
  const localizedCart = decorateCartForStorefront(canonicalCart, { countryCode: "US", currency: "USD" }, db);
  const checkoutPrice = calculateProductPrice({ productId, variantId: null, destinationCountryCode: "US", persistSnapshot: false, db });
  assert.equal(localizedCart.items[0].unitPrice.amountMinor, checkoutPrice.sellingPriceMinor);
  assert.equal(localizedCart.priceDestinationCountryCode, "US");

  // An unverified exact row must fail closed instead of silently falling back
  // to generic parent economics.
  const variantInsert = db.prepare(
    "INSERT INTO shop_product_variants (product_id, sku, name, attributes_json, stock_status, is_active) VALUES (?, 'FF-R7-RED', 'Red', '{}', 'in_stock', 1)",
  ).run(productId);
  const variantId = Number(variantInsert.lastInsertRowid);
  const genericBefore = latestPublicPrice(productId, variantId, db);
  assert.ok(genericBefore);
  const supplierRow = db.prepare("SELECT supplier_id AS id FROM shop_product_supply WHERE id = ?").get(supply.id);
  db.prepare(
    `INSERT INTO shop_product_supply (
      product_id, variant_id, supplier_id, supplier_product_url, cost_minor, shipping_cost_minor,
      other_cost_minor, cost_currency, availability_state, stock_quantity, ships_to_json,
      verified_at, verification_notes
    ) VALUES (?, ?, ?, 'https://supplier.example/item/round-seven-stock', 5000, 900, 0, 'USD', 'available', 4, '[]', NULL, 'unverified exact draft')`,
  ).run(productId, variantId, supplierRow.id);
  assert.equal(latestPublicPrice(productId, variantId, db), null);
  assert.throws(
    () => calculateProductPrice({ productId, variantId, destinationCountryCode: "US", persistSnapshot: false, db }),
    /exact product/,
  );
  assert.throws(
    () => addCartItem({ cartId: Number(localizedCartInsert.lastInsertRowid), productId, variantId, quantity: 1, db }),
    /pricing is not currently publicly available/,
  );

  // Admin revenue is net of provider-verified refund totals rather than the
  // original gross order total.
  db.prepare(
    `INSERT INTO shop_orders (order_number, user_id, customer_email, customer_name, status, payment_status, currency, subtotal_minor, shipping_minor, tax_minor, total_minor, country_code, idempotency_key)
     VALUES ('FF-20990301-ROUND7REV', 1, 'refund@example.com', 'Refund Customer', 'paid', 'partially_refunded', 'USD', 10000, 0, 0, 10000, 'US', 'round7-revenue-order')`,
  ).run();
  const revenueOrder = db.prepare("SELECT id FROM shop_orders WHERE order_number = 'FF-20990301-ROUND7REV'").get();
  db.prepare(
    `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, idempotency_key, live_mode, refunded_minor)
     VALUES (?, 'stripe', 'partially_refunded', 10000, 'USD', 'round7-revenue-payment', 0, 4000)`,
  ).run(revenueOrder.id);
  const metrics = getAdminOverviewMetrics(admin, db);
  assert.equal(metrics.revenue.find((row) => row.currency === "USD").amountMinor, 6000);

  // AliExpress media CDN hosts are supplier-source references and cannot be
  // accepted as public product image URLs merely because the marketplace host
  // string itself is absent.
  assert.match(structuralPublicUrlIssue("https://ae01.alicdn.com/kf/H1234567890abcdef.jpg") ?? "", /supplier marketplace/);

  // Webhook bodies are capped while streaming, before authentication work.
  await assert.rejects(
    () => readBoundedRequestText(new Request("https://fragforge.test/webhook", { method: "POST", body: "x".repeat(128) }), { maxBytes: 32, timeoutMs: 1000 }),
    (error) => error instanceof HttpBodyError && error.status === 413,
  );
  const small = await readBoundedRequestText(new Request("https://fragforge.test/webhook", { method: "POST", body: "{\"ok\":true}" }), { maxBytes: 32, timeoutMs: 1000 });
  assert.equal(small, "{\"ok\":true}");
});

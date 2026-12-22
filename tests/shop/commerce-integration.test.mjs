import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus, getPublishedProductBySlug, getAdminProduct } = require(
  path.join(compiledDir, "lib/shop/catalog.js"),
);
const { getOrCreateCart, addCartItem, getCartDTO } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createOrderFromCart, calculateCheckoutQuote, getPublicOrderForUser, transitionOrderStatus } = require(
  path.join(compiledDir, "lib/shop/orders.js"),
);
const { createShippingZone, createShippingRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { getAdminFulfillmentOrder, recordManualSupplierPurchase } = require(path.join(compiledDir, "lib/shop/admin.js"));
const { decryptJsonFromStorage } = require(path.join(compiledDir, "lib/shop/pii.js"));

const admin = {
  id: 1,
  email: "owner@example.com",
  username: "owner",
  pro: 1,
  role: "owner",
  avatar: null,
  bio: "",
};

test("manual product approval, cart, atomic order, outbox dedupe and private fulfillment data", () => {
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
      minimumProfitMinor: 500,
      roundingIncrementMinor: 100,
      roundingMode: "up",
      targetCurrency: "USD",
      active: true,
    },
    admin.id,
    db,
  );

  const { productId } = createManualProductDraft(
    {
      title: "Verified Test Diecast",
      description: "Manually verified test record",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Cars",
      scale: "1:64",
      manufacturer: "Test Manufacturer",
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
      verificationNotes: "Test record explicitly verified by administrator",
      images: [{ url: "/uploads/products/test.jpg", alt: "Test diecast" }],
      variants: [
        {
          sku: "TEST-DIECAST-RED",
          name: "Red",
          supplierVariantId: "red",
          attributes: { color: "red" },
          stockStatus: "in_stock",
        },
      ],
      specifications: [{ name: "Scale", value: "1:64" }],
    },
    admin,
    db,
  );

  transitionProductStatus({ productId, action: "rights_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "authenticity_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "approved", actor: admin, db });
  transitionProductStatus({ productId, action: "published", actor: admin, db });

  const publicProduct = getPublishedProductBySlug("verified-test-diecast", db);
  assert.ok(publicProduct);
  assert.equal(publicProduct.price.amountMinor, 2000);
  const serializedPublicProduct = JSON.stringify(publicProduct);
  for (const forbidden of ["supplierCost", "supplierProductUrl", "profitMinor", "marginBp", "shippingCostMinor"]) {
    assert.equal(serializedPublicProduct.includes(forbidden), false, `${forbidden} leaked publicly`);
  }

  const zoneId = createShippingZone(
    {
      name: "United States test zone",
      importDutyNotice: "Duties may apply.",
      countryCodes: ["US"],
    },
    admin,
    db,
  );
  createShippingRate(
    { zoneId, name: "Verified international shipping", minDeliveryDays: 10, maxDeliveryDays: 20, priceMinor: 500, currency: "USD" },
    admin,
    db,
  );

  const cart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  const variantId = publicProduct.variants[0].id;
  addCartItem({ cartId: cart.id, productId, variantId, quantity: 2, db });
  const cartDto = getCartDTO(cart.id, db);
  assert.equal(cartDto.subtotal.amountMinor, 4000);

  process.env.ADMIN_ORDER_EMAIL = "orders@example.com";
  const checkoutQuote = calculateCheckoutQuote({ cartId: cart.id, userId: admin.id, countryCode: "US", db });
  assert.equal(checkoutQuote.items[0].productTitle, "Verified Test Diecast");
  assert.equal(checkoutQuote.items[0].variantName, "Red");
  const order = createOrderFromCart(
    {
      cartId: cart.id,
      quoteHash: checkoutQuote.quoteHash,
      userId: admin.id,
      customerEmail: "customer@example.com",
      customerName: "Test Customer",
      shippingAddress: {
        fullName: "Test Customer",
        line1: "1 Test Street",
        city: "Austin",
        region: "TX",
        postalCode: "78701",
        countryCode: "US",
        phone: "+10000000000",
      },
      idempotencyKey: "integration-test-order-1",
    },
    db,
  );
  assert.equal(order.idempotentReplay, false);

  const replay = createOrderFromCart(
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
      idempotencyKey: "integration-test-order-1",
      quoteHash: checkoutQuote.quoteHash,
    },
    db,
  );
  assert.equal(replay.idempotentReplay, true);

  const publicOrder = getPublicOrderForUser(order.orderNumber, admin.id, db);
  assert.ok(publicOrder);
  assert.equal(publicOrder.subtotal.amountMinor, 4000);
  assert.equal(publicOrder.shipping.amountMinor, 500);
  assert.equal(publicOrder.total.amountMinor, 4500);
  assert.equal(JSON.stringify(publicOrder).includes("supplier"), false);

  const outboxCount = db
    .prepare("SELECT COUNT(*) AS count FROM shop_email_outbox WHERE order_id = ?")
    .get(order.orderId).count;
  assert.equal(outboxCount, 2);
  assert.deepEqual(
    db.prepare("SELECT DISTINCT status FROM shop_email_outbox WHERE order_id = ? ORDER BY status").all(order.orderId).map((row) => row.status),
    ["queued"],
  );
  const adminEmail = db
    .prepare("SELECT subject, body_text FROM shop_email_outbox WHERE order_id = ? AND email_type = 'admin_order_notification'")
    .get(order.orderId);
  assert.equal(adminEmail.subject, `NEW CUSTOMER ORDER - ${order.orderNumber}`);
  assert.equal(adminEmail.body_text.includes("1 Test Street"), false);
  const decryptedAdminBody = decryptJsonFromStorage(adminEmail.body_text).body;
  assert.ok(decryptedAdminBody.includes("1 Test Street"));
  for (const forbidden of ["supplier cost", "profit", "margin", "Supplier buying price"]) {
    assert.equal(decryptedAdminBody.toLowerCase().includes(forbidden.toLowerCase()), false);
  }

  const unsupportedCart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  addCartItem({ cartId: unsupportedCart.id, productId, variantId, quantity: 1, db });
  assert.throws(
    () =>
      createOrderFromCart(
        {
          cartId: unsupportedCart.id,
          userId: admin.id,
          customerEmail: "customer@example.com",
          customerName: "Test Customer",
          shippingAddress: {
            fullName: "Test Customer",
            line1: "1 Test Street",
            city: "Colombo",
            countryCode: "LK",
          },
          idempotencyKey: "integration-test-order-unsupported-country",
          quoteHash: "0".repeat(64),
        },
        db,
      ),
    /has not been verified|not currently supported/,
  );

  const storedAddress = db
    .prepare("SELECT full_name, line1, encrypted_payload FROM shop_order_addresses WHERE order_id = ?")
    .get(order.orderId);
  assert.equal(storedAddress.full_name, "");
  assert.equal(storedAddress.line1, "");
  assert.ok(storedAddress.encrypted_payload);
  assert.equal(storedAddress.encrypted_payload.includes("Test Street"), false);

  const fulfillment = getAdminFulfillmentOrder(order.orderId, admin, db);
  assert.ok(fulfillment);
  assert.equal(fulfillment.shippingAddress.line1, "1 Test Street");
  assert.equal(fulfillment.items[0].supplierPurchaseCostMinor, 1000);
  assert.equal(fulfillment.items[0].supplierShippingCostMinor, 200);
  assert.equal(fulfillment.items[0].supplierProductUrl, "https://www.aliexpress.com/item/1234567890.html");

  const adminProduct = getAdminProduct(productId, admin, db);
  assert.equal(adminProduct.supply[0].cost.amountMinor, 1000);
  assert.equal(adminProduct.pricing.sellingPrice.amountMinor, 2000);

  assert.throws(
    () => transitionOrderStatus({ orderId: order.orderId, status: "paid", actor: admin, db }),
    /verified payment-provider/,
  );
  const supplierOrderId = db
    .prepare("SELECT id FROM shop_supplier_orders WHERE order_id = ? LIMIT 1")
    .get(order.orderId).id;
  assert.throws(
    () => recordManualSupplierPurchase({ supplierOrderId, supplierOrderNumber: "TEST-SUPPLIER-ORDER" }, admin, db),
    /payment is provider-verified/,
  );
});

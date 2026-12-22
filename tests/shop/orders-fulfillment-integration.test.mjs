import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus, getPublishedProductBySlug } = require(
  path.join(compiledDir, "lib/shop/catalog.js"),
);
const { getOrCreateCart, addCartItem } = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createOrderFromCart, calculateCheckoutQuote, getPublicOrderForUser, listPublicOrdersForUser, transitionOrderStatus } = require(
  path.join(compiledDir, "lib/shop/orders.js"),
);
const { createShippingZone, createShippingRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { recordVerifiedPaidEvent, recordVerifiedRefundEvent } = require(path.join(compiledDir, "lib/shop/payments/reconcile.js"));
const { createHostedCheckoutForOrder } = require(path.join(compiledDir, "lib/shop/payments/service.js"));
const { getAdminOrderDetail, updateSupplierOrderFulfillment, upsertOrderShipment } = require(
  path.join(compiledDir, "lib/shop/order-admin.js"),
);
const { retryEmailOutboxRow, sendDueEmails } = require(path.join(compiledDir, "lib/shop/email.js"));
const { decryptJsonFromStorage } = require(path.join(compiledDir, "lib/shop/pii.js"));
const { assertNoPrivateFields } = require(path.join(compiledDir, "lib/shop/dto.js"));

const admin = {
  id: 1,
  email: "owner@example.com",
  username: "owner",
  pro: 1,
  role: "owner",
  avatar: null,
  bio: "",
};

test("checkout validation, verified payment boundary, fulfillment tracking and honest email outbox", async () => {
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
      title: "Fulfillment Test Figure",
      description: "Explicit isolated test product",
      categorySlug: "anime-figures",
      categoryName: "Anime Figures",
      supplierName: "Verified Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/9988776655.html",
      supplierCostMinor: 1000,
      supplierShippingMinor: 200,
      otherCostMinor: 100,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      deliveryMinDays: 12,
      deliveryMaxDays: 24,
      verificationNotes: "Isolated test verification facts",
      images: [{ url: "/uploads/products/test-figure.jpg", alt: "Test figure" }],
      variants: [{ sku: "TEST-FIG-BLUE", name: "Blue", attributes: { color: "blue" }, stockStatus: "in_stock" }],
      specifications: [{ name: "Type", value: "Test collectible" }],
    },
    admin,
    db,
  );
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }
  const product = getPublishedProductBySlug("fulfillment-test-figure", db);
  const zoneId = createShippingZone(
    { name: "US fulfillment test", importDutyNotice: "Duties may apply.", countryCodes: ["US"] },
    admin,
    db,
  );
  const shippingRateId = createShippingRate(
    { zoneId, name: "Tracked international", priceMinor: 500, currency: "USD", minDeliveryDays: 12, maxDeliveryDays: 24 },
    admin,
    db,
  );
  const cart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  addCartItem({ cartId: cart.id, productId, variantId: product.variants[0].id, quantity: 1, db });

  const orderInput = {
    cartId: cart.id,
    userId: admin.id,
    customerEmail: "customer@example.com",
    customerName: "Test Customer",
    shippingAddress: {
      fullName: "Test Customer",
      line1: "10 Fulfillment Road",
      city: "Austin",
      region: "TX",
      postalCode: "78701",
      countryCode: "US",
      phone: "+10000000000",
    },
    shippingRateId,
    idempotencyKey: "orders-fulfillment-test-1",
  };
  const quote = calculateCheckoutQuote({ cartId: orderInput.cartId, userId: orderInput.userId, countryCode: orderInput.shippingAddress.countryCode, db });
  const order = createOrderFromCart({ ...orderInput, quoteHash: quote.quoteHash }, db);
  assert.equal(order.idempotentReplay, false);
  const initialPublic = getPublicOrderForUser(order.orderNumber, admin.id, db);
  assert.equal(initialPublic.total.amountMinor, 2500);
  assert.equal(initialPublic.status, "pending");
  assert.equal(initialPublic.paymentStatus, "unpaid");
  assert.equal(initialPublic.statusEvents.length, 1);
  assert.equal(initialPublic.shipments.length, 0);
  assertNoPrivateFields(initialPublic);
  assert.equal(listPublicOrdersForUser(admin.id, db)[0].orderNumber, order.orderNumber);
  const replacementCart = getOrCreateCart({ token: cart.token, userId: admin.id, currency: "USD", db });
  assert.notEqual(replacementCart.token, cart.token, "converted cart tokens must not be reused after checkout");

  const disabledCheckout = await createHostedCheckoutForOrder({
    input: { orderNumber: order.orderNumber, idempotencyKey: "hosted-checkout-test" },
    user: admin,
    db,
  });
  assert.equal(disabledCheckout.enabled, false);
  assert.equal(disabledCheckout.checkoutUrl, null);
  assert.match(disabledCheckout.message, /approves|disabled/i);
  assert.equal(getPublicOrderForUser(order.orderNumber, admin.id, db).status, "pending");

  const supplierOrderId = db
    .prepare("SELECT id FROM shop_supplier_orders WHERE order_id = ?")
    .get(order.orderId).id;
  assert.throws(
    () =>
      updateSupplierOrderFulfillment(
        { supplierOrderId, status: "purchased", supplierOrderNumber: "SUP-TEST-1" },
        admin,
        db,
      ),
    /provider-verified|net captured/,
  );
  assert.throws(
    () => transitionOrderStatus({ orderId: order.orderId, status: "confirmed", actor: admin, db }),
    /provider-verified|net captured/,
  );
  assert.throws(
    () =>
      upsertOrderShipment(
        {
          orderId: order.orderId,
          supplierOrderId,
          carrier: "Test Carrier",
          trackingNumber: "TRACK123456",
          status: "in_transit",
        },
        admin,
        db,
      ),
    /provider-verified|net captured/,
  );

  // Simulate the originating hosted-checkout row a real enabled provider
  // adapter would have created before redirecting the customer. The verifier
  // must reject otherwise-valid payment events that cannot be tied back to it.
  db.prepare("UPDATE shop_payments SET provider_checkout_id = ? WHERE order_id = ?").run("test-checkout-1", order.orderId);
  const wrongCheckoutEvent = {
    provider: "disabled",
    providerEventId: "test-wrong-checkout-event",
    providerPaymentId: "test-payment-1",
    providerCheckoutId: "different-checkout",
    orderNumber: order.orderNumber,
    type: "payment.paid",
    amountMinor: 2500,
    currency: "USD",
    rawPayloadJson: JSON.stringify({ test: true }),
  };
  assert.throws(
    () => recordVerifiedPaidEvent({ orderId: order.orderId, event: wrongCheckoutEvent, db }),
    /matching the verified provider checkout\/payment id/,
  );

  const event = {
    provider: "disabled",
    providerEventId: "test-payment-event-1",
    providerPaymentId: "test-payment-1",
    providerCheckoutId: "test-checkout-1",
    orderNumber: order.orderNumber,
    type: "payment.paid",
    amountMinor: 2500,
    currency: "USD",
    rawPayloadJson: JSON.stringify({ test: true }),
  };
  assert.deepEqual(recordVerifiedPaidEvent({ orderId: order.orderId, event, db }), { replay: false });
  assert.deepEqual(recordVerifiedPaidEvent({ orderId: order.orderId, event, db }), { replay: true });
  const paidOrder = getPublicOrderForUser(order.orderNumber, admin.id, db);
  assert.equal(paidOrder.status, "paid");
  assert.equal(paidOrder.paymentStatus, "paid");
  assert.ok(paidOrder.statusEvents.some((entry) => entry.status === "paid" && entry.actorType === "payment_provider"));

  for (const status of ["confirmed", "processing"]) {
    transitionOrderStatus({ orderId: order.orderId, status, note: `test ${status}`, actor: admin, db });
  }
  assert.throws(
    () => transitionOrderStatus({ orderId: order.orderId, status: "purchased_from_supplier", actor: admin, db }),
    /supplier checklist row/,
  );
  updateSupplierOrderFulfillment(
    {
      supplierOrderId,
      status: "purchased",
      supplierOrderNumber: "SUP-TEST-1",
      trackingNumber: "TRACK123456",
      carrier: "Test Carrier",
      notes: "Manual isolated test purchase record",
      adminApproved: true,
    },
    admin,
    db,
  );
  transitionOrderStatus({ orderId: order.orderId, status: "purchased_from_supplier", note: "recorded supplier purchase", actor: admin, db });
  updateSupplierOrderFulfillment(
    {
      supplierOrderId,
      status: "shipped_by_supplier",
      supplierOrderNumber: "SUP-TEST-1",
      trackingNumber: "TRACK123456",
      carrier: "Test Carrier",
      notes: "Supplier shipment evidence recorded",
      adminApproved: true,
    },
    admin,
    db,
  );
  const shipment = upsertOrderShipment(
    {
      orderId: order.orderId,
      supplierOrderId,
      carrier: "Test Carrier",
      trackingNumber: "TRACK123456",
      status: "in_transit",
      publicNote: "Isolated test tracking",
      privateNote: "private operational note",
    },
    admin,
    db,
  );
  transitionOrderStatus({ orderId: order.orderId, status: "shipped", note: "tracked supplier shipment", actor: admin, db });
  upsertOrderShipment(
    {
      shipmentId: shipment.shipmentId,
      orderId: order.orderId,
      supplierOrderId,
      carrier: "Test Carrier",
      trackingNumber: "TRACK123456",
      status: "delivered",
      publicNote: "Isolated test tracking",
      privateNote: "private operational note",
    },
    admin,
    db,
  );
  updateSupplierOrderFulfillment(
    {
      supplierOrderId,
      status: "delivered",
      supplierOrderNumber: "SUP-TEST-1",
      trackingNumber: "TRACK123456",
      carrier: "Test Carrier",
      notes: "Supplier delivery evidence recorded",
      adminApproved: true,
    },
    admin,
    db,
  );
  transitionOrderStatus({ orderId: order.orderId, status: "delivered", note: "tracked delivery evidence", actor: admin, db });

  const trackedPublic = getPublicOrderForUser(order.orderNumber, admin.id, db);
  assert.equal(trackedPublic.status, "delivered");
  assert.equal(trackedPublic.shipments.length, 1);
  assert.equal(trackedPublic.shipments[0].trackingNumber, "TRACK123456");
  assert.equal(JSON.stringify(trackedPublic).includes("private operational note"), false);
  assertNoPrivateFields(trackedPublic);

  const adminDetail = getAdminOrderDetail(order.orderNumber, admin, db);
  assert.equal(adminDetail.shippingAddress.line1, "10 Fulfillment Road");
  assert.equal(adminDetail.supplierOrders[0].purchaseCostMinor, 1000);
  assert.equal(adminDetail.supplierOrders[0].supplierProductUrl.includes("aliexpress.com/item/9988776655"), true);

  // Repeating the identical correction is a no-op for email purposes; only
  // the earlier legitimate in-transit -> delivered change generated a second update.
  upsertOrderShipment(
    {
      shipmentId: shipment.shipmentId,
      orderId: order.orderId,
      supplierOrderId,
      carrier: "Test Carrier",
      trackingNumber: "TRACK123456",
      status: "delivered",
      publicNote: "Isolated test tracking",
      privateNote: "private operational note",
    },
    admin,
    db,
  );
  const trackingRows = db
    .prepare("SELECT COUNT(*) AS count FROM shop_email_outbox WHERE order_id = ? AND email_type = 'customer_tracking_update'")
    .get(order.orderId).count;
  assert.equal(trackingRows, 2, "identical tracking corrections must not duplicate customer email rows");
  const statusRows = db
    .prepare("SELECT COUNT(*) AS count FROM shop_email_outbox WHERE order_id = ? AND email_type = 'customer_order_status_update'")
    .get(order.orderId).count;
  assert.ok(statusRows >= 6, "paid and fulfillment transitions should queue customer updates");

  const bodies = db
    .prepare("SELECT body_text FROM shop_email_outbox WHERE order_id = ?")
    .all(order.orderId)
    .map((row) => decryptJsonFromStorage(row.body_text).body)
    .join("\n");
  for (const forbidden of ["supplier cost", "profit", "margin", "aliexpress.com/item/9988776655", "private operational note"]) {
    assert.equal(bodies.toLowerCase().includes(forbidden.toLowerCase()), false, `${forbidden} leaked into email`);
  }

  const refundEvent = {
    ...event,
    providerEventId: "test-refund-event-1",
    providerPaymentId: "test-payment-1",
    type: "payment.refunded",
    rawPayloadJson: JSON.stringify({ testRefund: true }),
  };
  assert.deepEqual(recordVerifiedRefundEvent({ orderId: order.orderId, event: refundEvent, providerCumulativeRefundedMinor: refundEvent.amountMinor, db }), {
    replay: false,
    refundState: "refunded",
  });
  assert.equal(recordVerifiedRefundEvent({ orderId: order.orderId, event: refundEvent, providerCumulativeRefundedMinor: refundEvent.amountMinor, db }).replay, true);
  const refundedPublic = getPublicOrderForUser(order.orderNumber, admin.id, db);
  assert.equal(refundedPublic.status, "refunded");
  assert.equal(refundedPublic.paymentStatus, "refunded");

  delete process.env.RESEND_API_KEY;
  delete process.env.ORDERS_FROM_EMAIL;
  const delivery = await sendDueEmails(50, db);
  assert.equal(delivery.disabled, true);
  assert.equal(delivery.sent, 0);
  const disabledRows = db
    .prepare("SELECT COUNT(*) AS count FROM shop_email_outbox WHERE status = 'disabled' AND error LIKE '%RESEND_API_KEY%'")
    .get().count;
  assert.ok(disabledRows > 0);
  const firstDisabled = db.prepare("SELECT id FROM shop_email_outbox WHERE status = 'disabled' ORDER BY id LIMIT 1").get();
  retryEmailOutboxRow(firstDisabled.id, admin, db);
  assert.equal(db.prepare("SELECT status FROM shop_email_outbox WHERE id = ?").get(firstDisabled.id).status, "queued");
});

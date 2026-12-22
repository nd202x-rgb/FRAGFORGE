import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const { createManualProductDraft, getPublishedProductBySlug, transitionProductStatus } = require(
  path.join(compiledDir, "lib/shop/catalog.js"),
);
const {
  listSupplyRecords,
  listSupplyDestinations,
  updateSupplyRecord,
  upsertSupplyDestination,
  deleteSupplyDestination,
  listImportJobs,
} = require(path.join(compiledDir, "lib/shop/suppliers.js"));

const admin = {
  id: 1,
  email: "owner@example.com",
  username: "owner",
  pro: 1,
  role: "owner",
  avatar: null,
  bio: "",
};
const member = { ...admin, id: 2, email: "member@example.com", username: "member", role: "member", pro: 0 };

function manualInput(overrides = {}) {
  return {
    title: "Stage Supplier Test Car",
    description: "Supplier HTML <script>bad()</script><p>Verified plain fact</p>",
    categorySlug: "diecast-model-cars",
    categoryName: "Diecast Cars",
    scale: "1:64",
    manufacturer: "Verified Manufacturer",
    supplierName: "Ali Verified Store",
    supplierType: "aliexpress",
    supplierUrl: "https://verified-store.aliexpress.com",
    supplierProductUrl: "https://www.aliexpress.com/item/1234567890.html?spm=test",
    supplierCostMinor: 1250,
    supplierShippingMinor: 300,
    otherCostMinor: 75,
    costCurrency: "USD",
    availabilityState: "available",
    stockQuantity: 8,
    shipsTo: ["LK"],
    deliveryMinDays: 12,
    deliveryMaxDays: 25,
    destinations: [
      { countryCode: "LK", shippingCostMinor: 450, currency: "USD", deliveryMinDays: 12, deliveryMaxDays: 25, notes: "manually checked" },
      { countryCode: "US", shippingCostMinor: 700, currency: "USD", deliveryMinDays: 15, deliveryMaxDays: 30, notes: "manually checked" },
    ],
    verificationNotes: "Test record manually verified against administrator-visible supplier facts",
    images: [{ url: "/uploads/products/test.jpg", alt: "Test image" }],
    variants: [{ sku: "SUPPLY-STAGE-1", name: "Blue", supplierVariantId: "blue", attributes: { color: "blue" }, stockStatus: "in_stock" }],
    specifications: [{ name: "Scale", value: "1:64" }],
    ...overrides,
  };
}

test("manual AliExpress import, provenance, per-destination facts, admin-only supply updates and hidden-until-publish", () => {
  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@example.com",
    "owner",
    "test-only",
  );
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'member', 0)").run(
    "member@example.com",
    "member",
    "test-only",
  );
  createPricingRule(
    { productId: null, profitType: "fixed", fixedProfitMinor: 800, minimumProfitMinor: 500, roundingIncrementMinor: 100, roundingMode: "up", targetCurrency: "USD", active: true },
    admin.id,
    db,
  );

  assert.throws(
    () => createManualProductDraft(manualInput({ supplierProductUrl: "https://evil.example/item/1234567890.html" }), admin, db),
    /valid individual HTTPS AliExpress product URL/,
  );
  assert.throws(() => createManualProductDraft(manualInput({ title: "Member Attempt", slug: "member-attempt" }), member, db), /Administrator access required/);

  const { productId, importJobId } = createManualProductDraft(manualInput(), admin, db);
  const product = db.prepare("SELECT status, description, content_rights_status, authenticity_status FROM shop_products WHERE id = ?").get(productId);
  assert.equal(product.status, "pending_approval");
  assert.equal(product.content_rights_status, "unverified");
  assert.equal(product.authenticity_status, "unverified");
  assert.equal(product.description.includes("<script>"), false);
  assert.equal(getPublishedProductBySlug("stage-supplier-test-car", db), null);

  const supplyRow = db
    .prepare(
      `SELECT sp.supplier_item_id, sp.stock_quantity, sp.ships_to_json, s.supplier_type
       FROM shop_product_supply sp JOIN shop_suppliers s ON s.id = sp.supplier_id WHERE sp.product_id = ?`,
    )
    .get(productId);
  assert.equal(supplyRow.supplier_item_id, "1234567890");
  assert.equal(supplyRow.stock_quantity, 8);
  assert.equal(supplyRow.supplier_type, "aliexpress");
  assert.deepEqual(JSON.parse(supplyRow.ships_to_json), ["LK", "US"]);

  const supply = listSupplyRecords(admin, db).find((record) => record.productId === productId);
  assert.ok(supply);
  const destinations = listSupplyDestinations(supply.id, admin, db);
  assert.equal(destinations.length, 2);
  assert.equal(destinations.find((entry) => entry.countryCode === "LK").shippingCostMinor, 450);
  assert.equal(destinations.find((entry) => entry.countryCode === "US").deliveryMaxDays, 30);
  assert.ok(destinations.every((entry) => entry.verifiedAt));

  const jobs = listImportJobs(admin, db);
  const job = jobs.find((entry) => entry.id === importJobId);
  assert.equal(job.importType, "manual");
  assert.equal(job.status, "normalized");
  assert.equal(job.productId, productId);
  assert.equal(JSON.stringify(job).includes("supplierCostMinor"), false);

  assert.throws(
    () => transitionProductStatus({ productId, action: "published", actor: admin, db }),
    /Only approved products|rights|Authenticity/,
  );

  const updated = updateSupplyRecord(
    supply.id,
    {
      supplierProductUrl: supply.supplierProductUrl,
      supplierItemId: supply.supplierItemId,
      costMinor: 1300,
      shippingCostMinor: 325,
      otherCostMinor: 80,
      costCurrency: "USD",
      availabilityState: "low_stock",
      stockQuantity: 3,
      shipsTo: ["LK", "US"],
      deliveryMinDays: 10,
      deliveryMaxDays: 22,
      verificationNotes: "Re-verified availability and delivery in supplier-import integration test",
      markVerified: true,
    },
    admin,
    db,
  );
  assert.equal(updated.costMinor, 1300);
  assert.equal(updated.availabilityState, "low_stock");
  assert.ok(updated.verifiedAt);

  const gb = upsertSupplyDestination(
    supply.id,
    { countryCode: "GB", shippingCostMinor: 650, currency: "USD", deliveryMinDays: 14, deliveryMaxDays: 28, notes: "test-verified", verified: true },
    admin,
    db,
  );
  assert.equal(gb.countryCode, "GB");
  assert.deepEqual(JSON.parse(db.prepare("SELECT ships_to_json FROM shop_product_supply WHERE id = ?").get(supply.id).ships_to_json), ["GB", "LK", "US"]);
  deleteSupplyDestination(supply.id, "GB", admin, db);
  assert.deepEqual(JSON.parse(db.prepare("SELECT ships_to_json FROM shop_product_supply WHERE id = ?").get(supply.id).ships_to_json), ["LK", "US"]);

  assert.throws(() => listSupplyRecords(member, db), /Administrator access required/);
  const publicBoundaryCheck = db
    .prepare("SELECT id, slug, title, description, status, scale, manufacturer, brand, published_at FROM shop_products WHERE id = ?")
    .get(productId);
  assert.equal(JSON.stringify(publicBoundaryCheck).includes("cost_minor"), false);
});

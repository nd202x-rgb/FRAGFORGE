import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createManualProductDraft } = require(path.join(compiledDir, "lib/shop/catalog.js"));
const { publicApiError } = require(path.join(compiledDir, "lib/shop/public-api.js"));
const { apiErrorResponse } = require(path.join(compiledDir, "lib/shop/api.js"));
const { normalizeAliExpressOfficialImport } = require(path.join(compiledDir, "lib/suppliers/aliexpress.js"));
const { copyAuthorizedAliExpressApiImages } = require(path.join(compiledDir, "lib/suppliers/aliexpress-media.js"));

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function manualInput(overrides = {}) {
  return {
    title: "Round Nine Category Car",
    description: "round nine category test",
    categorySlug: "diecast-model-cars",
    categoryName: "Malicious Typo Rename",
    supplierName: "Round Nine Supplier",
    supplierProductUrl: "https://supplier.example/item/round-nine",
    supplierCostMinor: 1000,
    supplierShippingMinor: 200,
    costCurrency: "USD",
    availabilityState: "unknown",
    shipsTo: [],
    verificationNotes: "round nine isolated test verification",
    images: [],
    variants: [],
    specifications: [],
    ...overrides,
  };
}

test("round 9 category import is constrained and domain validation errors keep accurate statuses", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@example.com",
    "owner",
    "test-only",
  );

  const { productId } = createManualProductDraft(manualInput(), admin, db);
  const category = db
    .prepare("SELECT c.name FROM shop_categories c JOIN shop_products p ON p.category_id = c.id WHERE p.id = ?")
    .get(productId);
  assert.equal(category.name, "Diecast Model Cars");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_categories WHERE slug = 'diecast-cars'").get().count, 0);
  assert.throws(
    () => createManualProductDraft(manualInput({ title: "Unknown Category Car", categorySlug: "diecast-cars" }), admin, db),
    /Choose an existing active catalog category/,
  );

  for (const message of ["Product availability is not currently verified", "Selected variant availability is not currently verified"]) {
    const response = publicApiError(new Error(message));
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, message);
  }

  const adminValidation = apiErrorResponse(
    new Error("Enter a valid individual HTTPS AliExpress product URL such as https://www.aliexpress.com/item/1234567890.html"),
  );
  assert.equal(adminValidation.status, 400);
  assert.match((await adminValidation.json()).error, /valid individual HTTPS AliExpress product URL/);
});

test("round 9 official API images require authorization then controlled-copy to validated local media", async () => {
  const detailPayload = {
    result: {
      subject: "Round Nine Official Collectible",
      store_name: "Round Nine Store",
      offer_sale_price: "12.50",
      currency: "USD",
      image_urls: "https://ae01.alicdn.com/kf/example.jpg",
    },
  };
  const freightPayload = { result: { freight_amount: "3.25", delivery_days: "20" } };
  const normalized = normalizeAliExpressOfficialImport({
    detailPayload,
    freightPayload,
    productUrl: "https://www.aliexpress.com/item/1234567890.html",
    productId: "1234567890",
    countryCode: "LK",
    currency: "USD",
    categorySlug: "diecast-model-cars",
  });
  assert.equal(normalized.sourceImages.length, 1);
  assert.equal(normalized.images, undefined);

  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("ALIEXPRESS_")) delete process.env[key];
  }
  try {
    await assert.rejects(
      () => copyAuthorizedAliExpressApiImages(normalized.sourceImages),
      /Authorized AliExpress image copying is disabled/,
    );

    process.env.ALIEXPRESS_APP_KEY = "round9-app-key";
    process.env.ALIEXPRESS_APP_SECRET = "round9-app-secret";
    process.env.ALIEXPRESS_ACCESS_TOKEN = "round9-access";
    process.env.ALIEXPRESS_REFRESH_TOKEN = "round9-refresh";
    process.env.ALIEXPRESS_API_GATEWAY = "https://api-sg.aliexpress.com/sync";
    process.env.ALIEXPRESS_API_ENABLED = "true";
    process.env.ALIEXPRESS_API_VALIDATED = "true";
    process.env.ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED = "true";

    globalThis.fetch = async () => new Response(Buffer.from(pngBase64, "base64"), {
      status: 200,
      headers: { "content-type": "image/png" },
    });
    const copied = await copyAuthorizedAliExpressApiImages(normalized.sourceImages);
    assert.equal(copied.length, 1);
    assert.match(copied[0].url, /^\/uploads\/products\/[a-z0-9-]+\.png$/);
    assert.equal(copied[0].sourceUrl, "https://ae01.alicdn.com/kf/example.jpg");
    assert.equal(copied[0].url.includes("alicdn"), false);

    const draftInput = { ...normalized, images: copied };
    const db = getDb();
    const { productId } = createManualProductDraft(draftInput, admin, db);
    const image = db.prepare("SELECT url, source_url, rights_status FROM shop_product_images WHERE product_id = ?").get(productId);
    assert.match(image.url, /^\/uploads\/products\//);
    assert.equal(image.source_url, "https://ae01.alicdn.com/kf/example.jpg");
    assert.equal(image.rights_status, "unverified");
    const filename = image.url.split("/").pop();
    assert.ok(existsSync(path.join(path.dirname(process.env.FRAGFORGE_DB_PATH), "uploads", "products", filename)));
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("ALIEXPRESS_")) delete process.env[key];
    }
    for (const [key, value] of Object.entries(savedEnv)) {
      if (key.startsWith("ALIEXPRESS_")) process.env[key] = value;
    }
  }
});

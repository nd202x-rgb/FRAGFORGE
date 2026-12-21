import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { computeSellingPrice, convertMinorAmount } from "../../src/lib/shop/pricing-core.ts";

async function importWithoutServerOnly<T>(sourcePath: string, exportName: string): Promise<T> {
  const directory = mkdtempSync(path.join(tmpdir(), "fragforge-shop-test-"));
  let source = readFileSync(sourcePath, "utf8").replace('import "server-only";', "");
  if (sourcePath.endsWith("dto.ts")) {
    writeFileSync(
      path.join(directory, "privacy.ts"),
      readFileSync(path.join(path.dirname(sourcePath), "privacy.ts"), "utf8").replace('import "server-only";', ""),
    );
    source = source.replace('from "./privacy"', 'from "./privacy.ts"');
  }
  const target = path.join(directory, path.basename(sourcePath));
  writeFileSync(target, source);
  const importedModule = (await import(pathToFileURL(target).href)) as Record<string, T>;
  return importedModule[exportName];
}

test("pricing matches the required fixed-profit example in integer minor units", () => {
  const result = computeSellingPrice({
    supplierCostMinor: 200_000,
    supplierShippingMinor: 50_000,
    otherCostMinor: 20_000,
    sourceCurrency: "LKR",
    targetCurrency: "LKR",
    profitType: "fixed",
    fixedProfitMinor: 130_000,
  });
  assert.equal(result.totalCostMinor, 270_000);
  assert.equal(result.sellingPriceMinor, 400_000);
  assert.equal(result.profitMinor, 130_000);
  assert.equal(result.marginBp, 3250);
});

test("pricing supports percentage, custom, minimum profit, rounding and exact FX conversion", () => {
  const percentage = computeSellingPrice({
    supplierCostMinor: 10_000,
    supplierShippingMinor: 1_000,
    otherCostMinor: 500,
    sourceCurrency: "USD",
    targetCurrency: "LKR",
    fxRate: "300.25",
    profitType: "percentage",
    profitPercentageBp: 2500,
    minimumProfitMinor: 100_000,
    roundingIncrementMinor: 100,
    roundingMode: "nearest",
  });
  assert.equal(percentage.totalCostMinor, Math.round(11_500 * 300.25));
  assert.ok(percentage.profitMinor >= 100_000);
  assert.equal(percentage.sellingPriceMinor % 100, 0);

  const custom = computeSellingPrice({
    supplierCostMinor: 2_000,
    supplierShippingMinor: 0,
    otherCostMinor: 0,
    sourceCurrency: "USD",
    targetCurrency: "USD",
    profitType: "custom",
    customSellingPriceMinor: 5_001,
    minimumProfitMinor: 3_500,
    roundingIncrementMinor: 100,
    roundingMode: "down",
  });
  assert.equal(custom.sellingPriceMinor, 5_500);
  assert.equal(custom.profitMinor, 3_500);

  assert.equal(convertMinorAmount(10_000, "0.0033"), 33);
  assert.throws(() =>
    computeSellingPrice({
      supplierCostMinor: 1,
      supplierShippingMinor: 0,
      otherCostMinor: 0,
      sourceCurrency: "USD",
      targetCurrency: "LKR",
      profitType: "fixed",
      fixedProfitMinor: 1,
    }),
  /Missing FX rate/);
});

test("commerce schema migration creates versioned private/public foundation idempotently", async () => {
  process.env.ADMIN_EMAILS = "owner@example.com";
  const ensureShopSchema = await importWithoutServerOnly<(db: DatabaseSync) => void>(
    path.join(process.cwd(), "src/lib/shop/schema.ts"),
    "ensureShopSchema",
  );
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, username TEXT, password_hash TEXT, role TEXT NOT NULL DEFAULT 'member', pro INTEGER NOT NULL DEFAULT 0)",
  );
  db.prepare("INSERT INTO users (email, username, password_hash) VALUES (?, ?, ?)").run(
    "owner@example.com",
    "owner",
    "test",
  );
  ensureShopSchema(db);
  ensureShopSchema(db);

  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
  for (const table of [
    "schema_migrations",
    "admin_users",
    "shop_products",
    "shop_product_variants",
    "shop_product_images",
    "shop_product_specifications",
    "shop_suppliers",
    "shop_product_supply",
    "shop_product_supply_destinations",
    "shop_pricing_rules",
    "shop_price_calculation_snapshots",
    "shop_currencies",
    "shop_countries",
    "shop_fx_rates",
    "shop_shipping_zones",
    "shop_shipping_zone_countries",
    "shop_shipping_rates",
    "shop_carts",
    "shop_cart_items",
    "shop_wishlist_items",
    "shop_recently_viewed",
    "shop_compare_items",
    "shop_orders",
    "shop_order_items",
    "shop_order_addresses",
    "shop_order_status_events",
    "shop_payments",
    "shop_payment_events",
    "shop_supplier_orders",
    "shop_shipments",
    "shop_email_outbox",
    "shop_import_jobs",
    "shop_product_approval_events",
    "shop_admin_audit_log",
    "encyclopedia_articles",
    "community_posts",
    "community_comments",
    "community_reports",
    "moderation_actions",
  ]) {
    assert.ok(tables.has(table), `missing ${table}`);
  }
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 1").get() as { count: number }).count,
    1,
  );
  // Environment email addresses must never persist or bootstrap administrator
  // power: unverified email ownership could otherwise hijack admin access.
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM admin_users").get() as { count: number }).count,
    0,
  );
  assert.deepEqual(
    (db.prepare("SELECT code FROM shop_currencies ORDER BY code").all() as Array<{ code: string }>).map((row) => row.code),
    ["LKR", "USD"],
  );
  assert.ok(
    (db.prepare("SELECT COUNT(*) AS count FROM shop_categories WHERE slug IN ('diecast-model-cars','hot-wheels','anime-figures','collectors-accessories')").get() as { count: number }).count >= 4,
  );
  assert.ok(
    (db.prepare("SELECT COUNT(*) AS count FROM shop_countries WHERE code IN ('LK','US','GB','AU')").get() as { count: number }).count >= 4,
  );
  assert.throws(() =>
    db
      .prepare(
        `INSERT INTO shop_orders (order_number, customer_email, customer_name, status, currency,
         subtotal_minor, shipping_minor, total_minor, country_code, idempotency_key)
         VALUES ('T1', 'a@example.com', 'A', 'fake', 'USD', 1, 0, 1, 'US', 'test-key')`,
      )
      .run(),
  /CHECK/);
  db.close();
  delete process.env.ADMIN_EMAILS;
});

test("address PII helper uses authenticated AES-GCM encryption when configured", async () => {
  const encryptJsonForStorage = await importWithoutServerOnly<(value: unknown) => { ciphertext: string; keyId: string } | null>(
    path.join(process.cwd(), "src/lib/shop/pii.ts"),
    "encryptJsonForStorage",
  );
  const decryptJsonFromStorage = await importWithoutServerOnly<(value: string) => unknown>(
    path.join(process.cwd(), "src/lib/shop/pii.ts"),
    "decryptJsonFromStorage",
  );
  delete process.env.SHOP_DATA_ENCRYPTION_KEY;
  assert.equal(encryptJsonForStorage({ line1: "plaintext" }), null);
  process.env.SHOP_DATA_ENCRYPTION_KEY = "00".repeat(32);
  const encrypted = encryptJsonForStorage({ line1: "1 Test Street", countryCode: "US" });
  assert.ok(encrypted);
  assert.equal(encrypted.ciphertext.includes("Test Street"), false);
  assert.deepEqual(decryptJsonFromStorage(encrypted.ciphertext), { line1: "1 Test Street", countryCode: "US" });
  const tampered = encrypted.ciphertext.split(".");
  tampered[3] = tampered[3].replace(/.$/, tampered[3].endsWith("A") ? "B" : "A");
  assert.throws(() => decryptJsonFromStorage(tampered.join(".")));
  delete process.env.SHOP_DATA_ENCRYPTION_KEY;
});

test("public DTO privacy guard rejects private keys; commerce copy scan rejects supplier URLs/economics", async () => {
  const assertNoPrivateFields = await importWithoutServerOnly<(value: unknown, path?: string, scanFreeText?: boolean) => void>(
    path.join(process.cwd(), "src/lib/shop/dto.ts"),
    "assertNoPrivateFields",
  );
  assert.doesNotThrow(() =>
    assertNoPrivateFields({ title: "Public product", price: { amountMinor: 400000, currency: "LKR" } }),
  );
  for (const unsafeText of [
    { description: "See https://www.aliexpress.com/item/123.html" },
    { specifications: [{ name: "Note", value: "supplier cost $8" }] },
    { variants: [{ name: "profit margin edition" }] },
  ]) {
    assert.throws(() => assertNoPrivateFields(unsafeText, "payload", true), /Unsafe public/);
    assert.doesNotThrow(() => assertNoPrivateFields(unsafeText));
  }
  assert.doesNotThrow(() =>
    assertNoPrivateFields({ body: "What is the cost in the collector market? See https://example.com/discussion" }),
  );
  for (const forbidden of [
    { supplierCostMinor: 1 },
    { nested: [{ supplierShipping: { amountMinor: 1 } }] },
    { supplierProductUrl: "https://example.invalid/item" },
    { estimatedProfit: { amountMinor: 1 } },
    { marginBp: 1000 },
  ]) {
    assert.throws(() => assertNoPrivateFields(forbidden), /Private commerce field/);
  }
});

test("AliExpress URL parsing is local, host-restricted and extracts item ids", async () => {
  const parseAliExpressProductUrl = await importWithoutServerOnly<(value: string) => { productId: string | null; normalizedUrl: string; isAliExpressHost: boolean }>(
    path.join(process.cwd(), "src/lib/suppliers/aliexpress.ts"),
    "parseAliExpressProductUrl",
  );
  const parsed = parseAliExpressProductUrl("https://www.aliexpress.com/item/1234567890.html?spm=abc#fragment");
  assert.equal(parsed.isAliExpressHost, true);
  assert.equal(parsed.productId, "1234567890");
  assert.equal(parsed.normalizedUrl.includes("#fragment"), false);
  assert.equal(parseAliExpressProductUrl("https://evil.example/item/1234567890.html").isAliExpressHost, false);
  assert.equal(parseAliExpressProductUrl("http://www.aliexpress.com/item/1234567890.html").isAliExpressHost, false);
  assert.equal(parseAliExpressProductUrl("not a url").isAliExpressHost, false);
});

test("AliExpress official adapter reports disabled state and deterministic signing without exposing secrets", async () => {
  const getAliExpressAdapterState = await importWithoutServerOnly<() => { enabled: boolean; missingConfiguration: string[]; capabilities: { automaticOrdering: string } }>(
    path.join(process.cwd(), "src/lib/suppliers/aliexpress.ts"),
    "getAliExpressAdapterState",
  );
  const signAliExpressParameters = await importWithoutServerOnly<(params: Record<string, string>, secret: string) => string>(
    path.join(process.cwd(), "src/lib/suppliers/aliexpress.ts"),
    "signAliExpressParameters",
  );
  for (const name of [
    "ALIEXPRESS_APP_KEY",
    "ALIEXPRESS_APP_SECRET",
    "ALIEXPRESS_ACCESS_TOKEN",
    "ALIEXPRESS_REFRESH_TOKEN",
    "ALIEXPRESS_API_GATEWAY",
    "ALIEXPRESS_API_ENABLED",
    "ALIEXPRESS_API_VALIDATED",
  ]) delete process.env[name];
  const state = getAliExpressAdapterState();
  assert.equal(state.enabled, false);
  assert.ok(state.missingConfiguration.includes("ALIEXPRESS_APP_KEY"));
  assert.ok(state.missingConfiguration.includes("ALIEXPRESS_API_GATEWAY"));
  assert.equal(state.capabilities.automaticOrdering, "disabled");
  assert.equal(
    signAliExpressParameters({ b: "2", a: "1", sign: "ignored" }, "secret"),
    "EF16F26C937CF52AE6F85DF2FD08B24A",
  );
});

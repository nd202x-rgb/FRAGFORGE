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
const {
  getAdminOverviewMetrics,
  listAdminProductEconomics,
  listPricingRules,
  setPricingRuleActive,
  deletePricingRule,
  listFxRates,
  listShippingZonesAdmin,
  listEncyclopediaArticles,
  getEncyclopediaArticle,
  listCommunityReportsAdmin,
  setReportStatus,
  updateProductDetails,
  addProductImage,
  updateProductImageRights,
  deleteProductImage,
  listAdminCustomers,
} = require(path.join(compiledDir, "lib/shop/dashboard.js"));
const { setFxRate, createShippingZone, createShippingRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const { upsertEncyclopediaArticle, createCommunityPost, reportCommunityContent, moderateCommunityContent } = require(
  path.join(compiledDir, "lib/shop/content.js"),
);

const admin = { id: 1, email: "owner@example.com", username: "owner", pro: 1, role: "owner", avatar: null, bio: "" };
const member = { id: 2, email: "member@example.com", username: "member", pro: 0, role: "member", avatar: null, bio: "" };

test("admin dashboard metrics, economics, pricing config, content and moderation", async () => {
  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@example.com", "owner", "test-only",
  );
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'member', 0)").run(
    "member@example.com", "member", "test-only",
  );

  // --- product + pricing setup ---
  const ruleId = createPricingRule(
    {
      productId: null,
      profitType: "percentage",
      profitPercentageBp: 5000,
      minimumProfitMinor: 300,
      roundingIncrementMinor: 100,
      roundingMode: "up",
      targetCurrency: "USD",
      active: true,
    },
    admin.id,
    db,
  );
  assert.ok(ruleId > 0);

  const { productId } = createManualProductDraft(
    {
      title: "Dashboard Test Diecast",
      description: "Explicit isolated test product",
      categorySlug: "diecast-model-cars",
      categoryName: "Diecast Model Cars",
      supplierName: "Dashboard Supplier",
      supplierProductUrl: "https://www.aliexpress.com/item/1122334455.html",
      supplierCostMinor: 800,
      supplierShippingMinor: 150,
      otherCostMinor: 50,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      deliveryMinDays: 10,
      deliveryMaxDays: 20,
      verificationNotes: "Isolated test facts",
      images: [{ url: "/uploads/products/test.jpg", alt: "Test" }],
      variants: [{ sku: "DASH-DIECAST-1", name: "Default", attributes: {}, stockStatus: "in_stock" }],
      specifications: [],
    },
    admin,
    db,
  );

  // --- product economics row ---
  transitionProductStatus({ productId, action: "rights_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "authenticity_verified", actor: admin, db });
  transitionProductStatus({ productId, action: "approved", actor: admin, db });
  transitionProductStatus({ productId, action: "published", actor: admin, db });

  const economics = listAdminProductEconomics(admin, db);
  const row = economics.find((entry) => entry.productId === productId);
  assert.ok(row, "economics row exists");
  assert.equal(row.supplierCostMinor, 800);
  assert.equal(row.supplierShippingMinor, 150);
  assert.equal(row.otherCostMinor, 50);
  assert.equal(row.supplierProductUrl, "https://www.aliexpress.com/item/1122334455.html");
  assert.ok(row.sellingPriceMinor > row.totalCostMinor, "selling price above cost");
  assert.ok(row.profitMinor > 0, "profit positive");
  assert.ok(row.marginBp > 0, "margin positive");
  assert.equal(row.availabilityState, "available");
  assert.equal(row.deliveryMinDays, 10);

  // --- pricing rule admin ---
  let rules = listPricingRules(admin, db);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].active, true);
  setPricingRuleActive(admin, ruleId, false, db);
  rules = listPricingRules(admin, db);
  assert.equal(rules[0].active, false);
  setPricingRuleActive(admin, ruleId, true, db);
  const productRuleId = createPricingRule(
    { productId, profitType: "custom", customPriceMinor: 2500, targetCurrency: "USD", active: true },
    admin.id,
    db,
  );
  rules = listPricingRules(admin, db);
  assert.equal(rules.length, 2);
  assert.ok(rules.some((rule) => rule.productId === productId), "product-specific rule listed");
  deletePricingRule(admin, productRuleId, db);
  assert.equal(listPricingRules(admin, db).length, 1);

  // --- FX + shipping configuration ---
  setFxRate(
    { baseCurrency: "USD", targetCurrency: "LKR", rate: "300", source: "test fixture rate", fetchedAt: new Date().toISOString() },
    admin,
    db,
  );
  const fxRates = listFxRates(admin, db);
  assert.equal(fxRates.length, 1);
  assert.equal(fxRates[0].active, true);
  assert.equal(fxRates[0].source, "test fixture rate");
  // supersede
  setFxRate(
    { baseCurrency: "USD", targetCurrency: "LKR", rate: "305.5", source: "test fixture rate v2", fetchedAt: new Date().toISOString() },
    admin,
    db,
  );
  const fxAfter = listFxRates(admin, db);
  assert.equal(fxAfter.filter((rate) => rate.active).length, 1);
  assert.equal(fxAfter.find((rate) => rate.active).rate, "305.5");

  const zoneId = createShippingZone(
    { name: "Test zone", description: "", importDutyNotice: "Duties are customer responsibility", countryCodes: ["US", "LK"] },
    admin,
    db,
  );
  createShippingRate(
    { zoneId, name: "Standard", minDeliveryDays: 10, maxDeliveryDays: 25, priceMinor: 999, currency: "USD" },
    admin,
    db,
  );
  const zones = listShippingZonesAdmin(admin, db);
  assert.equal(zones.length, 1);
  assert.deepEqual(zones[0].countries.sort(), ["LK", "US"]);
  assert.equal(zones[0].rates[0].priceMinor, 999);

  // --- encyclopedia content ---
  const articleId = upsertEncyclopediaArticle(
    {
      slug: "test-gtr",
      title: "Test GT-R article",
      category: "automotive",
      excerpt: "Test excerpt",
      body: "Test body content",
      status: "published",
    },
    admin,
    db,
  );
  assert.ok(articleId > 0);
  const articles = listEncyclopediaArticles(admin, db);
  assert.equal(articles.length, 16); // fifteen original seeded editorial guides plus this test article
  assert.equal(Object.getPrototypeOf(articles[0]), Object.prototype);
  assert.equal(articles.find((article) => article.slug === "test-gtr").status, "published");
  const fetched = getEncyclopediaArticle(admin, articleId, db);
  assert.equal(fetched.body, "Test body content");
  // upsert same slug updates instead of duplicating
  upsertEncyclopediaArticle(
    { slug: "test-gtr", title: "Test GT-R updated", category: "automotive", excerpt: "", body: "Updated", status: "draft" },
    admin,
    db,
  );
  assert.equal(listEncyclopediaArticles(admin, db).length, 16);
  assert.equal(listEncyclopediaArticles(admin, db).find((article) => article.slug === "test-gtr").title, "Test GT-R updated");

  // --- community moderation flow ---
  const postId = createCommunityPost({ title: "Test post", body: "Collector community post body" }, member, db);
  const reportId = reportCommunityContent(
    { targetType: "post", targetId: postId, reason: "spam test report", actor: member, db },
  );
  let reports = listCommunityReportsAdmin(admin, db);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].status, "open");
  assert.ok(reports[0].targetPreview.includes("Collector community post body"));
  setReportStatus(admin, reportId, "under_review", db);
  reports = listCommunityReportsAdmin(admin, db);
  assert.equal(reports[0].status, "under_review");
  moderateCommunityContent({ reportId, targetType: "post", targetId: postId, action: "hide", reason: "test hide", actor: admin, db });
  reports = listCommunityReportsAdmin(admin, db);
  assert.equal(reports[0].status, "resolved");
  assert.equal(reports[0].targetStatus, "hidden");
  const modActions = db.prepare("SELECT COUNT(*) AS count FROM moderation_actions").get();
  assert.ok(modActions.count >= 1, "moderation audit logged");

  // --- product details + images admin ---
  updateProductDetails(admin, productId, { title: "Dashboard Test Diecast v2", scale: "1:64", manufacturer: "Test Maker" }, db);
  const updated = db.prepare("SELECT title, scale, manufacturer FROM shop_products WHERE id = ?").get(productId);
  assert.equal(updated.title, "Dashboard Test Diecast v2");
  assert.equal(updated.scale, "1:64");

  const imageId = addProductImage(
    admin,
    productId,
    { url: "/uploads/products/extra.jpg", alt: "extra", sourceType: "owned", rightsStatus: "approved", isPrimary: false },
    db,
  );
  assert.ok(imageId > 0);
  assert.throws(
    () => addProductImage(admin, productId, { url: "http://insecure.example.com/x.jpg", alt: "" }, db),
    /HTTPS|authorized|uploads/i,
    "non-https image rejected",
  );
  updateProductImageRights(admin, imageId, "licensed", db);
  deleteProductImage(admin, imageId, db);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM shop_product_images WHERE id = ?").get(imageId).count, 0);

  // --- overview metrics ---
  const metrics = getAdminOverviewMetrics(admin, db);
  assert.equal(metrics.products.published, 1);
  assert.ok(metrics.customers.totalRegistered >= 2);
  assert.equal(typeof metrics.productLineContribution, "object");
  assert.equal(metrics.moderation.openReports, 0, "report resolved");

  // --- customers list shape ---
  const customers = listAdminCustomers(admin, db);
  assert.ok(Array.isArray(customers));

  // --- non-admin rejection on every sensitive function ---
  assert.throws(() => getAdminOverviewMetrics(member, db), /administrator/i);
  assert.throws(() => listAdminProductEconomics(member, db), /administrator/i);
  assert.throws(() => listPricingRules(member, db), /administrator/i);
  assert.throws(() => listFxRates(member, db), /administrator/i);
  assert.throws(() => listShippingZonesAdmin(member, db), /administrator/i);
  assert.throws(() => listEncyclopediaArticles(member, db), /administrator/i);
  assert.throws(() => listCommunityReportsAdmin(member, db), /administrator/i);
  assert.throws(() => listAdminCustomers(member, db), /administrator/i);
  assert.throws(() => updateProductDetails(member, productId, { title: "x" }, db), /administrator/i);
  assert.throws(() => addProductImage(member, productId, { url: "/uploads/products/x.jpg", alt: "" }, db), /administrator/i);

  // --- privacy scan: no private economics leak into a public-shaped object ---
  const { assertNoPrivateFields } = require(path.join(compiledDir, "lib/shop/dto.js"));
  assert.throws(
    () => assertNoPrivateFields({ supplierCostMinor: row.supplierCostMinor }),
    /private/i,
    "private field guard rejects supplier cost",
  );
});

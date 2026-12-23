import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: repo,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const compileDir = mkdtempSync(path.join(tmpdir(), "tessaro-seed-compile-"));
symlinkSync(path.join(repo, "node_modules"), path.join(compileDir, "node_modules"), "junction");
const shopSources = readdirSync(path.join(repo, "src/lib/shop"))
  .filter((file) => file.endsWith(".ts"))
  .map((file) => `src/lib/shop/${file}`);
const paymentSources = readdirSync(path.join(repo, "src/lib/shop/payments"))
  .filter((file) => file.endsWith(".ts"))
  .map((file) => `src/lib/shop/payments/${file}`);
run(
  process.execPath,
  [
    path.join(repo, "node_modules/typescript/bin/tsc"),
    "src/lib/db.ts",
    "src/lib/auth.ts",
    ...shopSources,
    ...paymentSources,
    "src/lib/suppliers/aliexpress.ts",
    "src/lib/suppliers/aliexpress-media.ts",
    "src/lib/gopro.ts",
    "src/lib/http-body.ts",
    "src/lib/http-upload.ts",
    "src/lib/media-validation.ts",
    "src/lib/chat-media.ts",
    "--outDir",
    compileDir,
    "--module",
    "commonjs",
    "--target",
    "es2022",
    "--moduleResolution",
    "node",
    "--esModuleInterop",
    "--skipLibCheck",
    "--strict",
    "--types",
    "node",
    "--rootDir",
    "src",
    "--pretty",
    "false",
  ],
);

process.env.SHOP_DATA_ENCRYPTION_KEY ||= "00".repeat(32);
const { getDb } = require(path.join(compileDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compileDir, "lib/shop/pricing.js"));
const { createManualProductDraft, transitionProductStatus } = require(path.join(compileDir, "lib/shop/catalog.js"));
const { createShippingZone, createShippingRate, setFxRate } = require(path.join(compileDir, "lib/shop/shipping.js"));
const { persistentUploadsDirectory } = require(path.join(compileDir, "lib/data-paths.js"));

const db = getDb();
let owner = db.prepare("SELECT id, email, username, role, pro, avatar, bio FROM users WHERE username = 'tessaro-owner'").get();
if (!owner) {
  // Demo-only credential hash shape; the account is not intended for real sign-in.
  // Real owner access should use normal registration plus ADMIN_USER_IDS/owner role setup.
  const inserted = db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@tessaro.local",
    "tessaro-owner",
    "demo-seed-no-password-login",
  );
  owner = { id: Number(inserted.lastInsertRowid), email: "owner@tessaro.local", username: "tessaro-owner", role: "owner", pro: 1, avatar: null, bio: "" };
}
const admin = { ...owner, bio: owner.bio ?? "", avatar: owner.avatar ?? null };

if (!db.prepare("SELECT id FROM shop_pricing_rules WHERE active = 1 LIMIT 1").get()) {
  createPricingRule(
    {
      productId: null,
      name: "Demo storefront fixed margin",
      profitType: "fixed",
      fixedProfitMinor: 1000,
      minimumProfitMinor: 500,
      roundingIncrementMinor: 100,
      roundingMode: "up",
      targetCurrency: "USD",
      active: true,
    },
    admin.id,
    db,
  );
}

if (!db.prepare("SELECT id FROM shop_fx_rates WHERE base_currency = 'USD' AND target_currency = 'LKR' AND active = 1 LIMIT 1").get()) {
  setFxRate(
    {
      baseCurrency: "USD",
      targetCurrency: "LKR",
      rate: "300",
      source: "Manual demonstration rate — replace with a vetted current FX source before live selling",
      fetchedAt: new Date().toISOString(),
    },
    admin,
    db,
  );
}

function zoneFor(countryCode) {
  return db.prepare(
    `SELECT z.id FROM shop_shipping_zones z
     JOIN shop_shipping_zone_countries c ON c.zone_id = z.id
     WHERE c.country_code = ? AND z.active = 1 LIMIT 1`,
  ).get(countryCode)?.id;
}
if (!zoneFor("LK")) {
  const zoneId = createShippingZone(
    {
      name: "Sri Lanka demonstration delivery zone",
      description: "Configurable demo zone for Sri Lankan customers.",
      importDutyNotice: "Sri Lankan customs duties, taxes and clearance charges may apply and remain the customer's responsibility unless explicitly stated.",
      countryCodes: ["LK"],
    },
    admin,
    db,
  );
  createShippingRate({ zoneId, name: "International tracked parcel", minDeliveryDays: 12, maxDeliveryDays: 28, priceMinor: 1800, currency: "USD" }, admin, db);
}
if (!zoneFor("US")) {
  const zoneId = createShippingZone(
    {
      name: "International demonstration delivery zone",
      description: "Configurable demo zone for international customers.",
      importDutyNotice: "Import duties, taxes and customs charges may apply depending on destination and are the customer's responsibility unless explicitly stated.",
      countryCodes: ["US", "GB", "DE", "FR", "AU", "CA", "AE", "IN", "SG", "JP"],
    },
    admin,
    db,
  );
  createShippingRate({ zoneId, name: "International tracked parcel", minDeliveryDays: 10, maxDeliveryDays: 24, priceMinor: 2400, currency: "USD" }, admin, db);
}

const uploadDir = persistentUploadsDirectory("products");
mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
for (const file of readdirSync(path.join(repo, "public/showroom"))) {
  if (/\.(jpg|webp)$/i.test(file)) copyFileSync(path.join(repo, "public/showroom", file), path.join(uploadDir, file));
}

const products = [
  {
    title: "AUTOart Lamborghini Reventón black 1:18 diecast",
    slug: "autoart-lamborghini-reventon-black-1-18",
    categorySlug: "miniature-cars",
    scale: "1:18",
    manufacturer: "AUTOart",
    brand: "Lamborghini",
    image: "lamborghini-reventon.webp",
    supplierProductUrl: "https://livecarmodel.com/products/1-18-autoart-lamborghini-reventon-matt-white-diecast-car-model-74594.html",
    supplierCostMinor: 36000,
    supplierShippingMinor: 2500,
    otherCostMinor: 500,
    description: "A rare 1:18 scale Lamborghini Reventón collector piece with the angular stealth-inspired presence that made the original car a modern icon. Demonstration catalogue listing for the Tessaro showroom; final live inventory must be owner-verified before sale.",
    specifications: [["Scale", "1:18"], ["Vehicle", "Lamborghini Reventón"], ["Manufacturer", "AUTOart"], ["Material", "Diecast metal with detailed components"], ["Market reference", "Rare examples commonly list around $347–$437 depending on color and condition"]],
    stockStatus: "limited",
  },
  {
    title: "Bburago Lamborghini Aventador LP700-4 yellow 1:18",
    slug: "bburago-lamborghini-aventador-lp700-4-yellow-1-18",
    categorySlug: "diecast-model-cars",
    scale: "1:18",
    manufacturer: "Bburago",
    brand: "Lamborghini",
    image: "lamborghini-aventador-bburago.jpg",
    supplierProductUrl: "https://www.amazon.com/Bburago-Lamborghini-Diecast-Vehicle-Colors/dp/B004I94XKW",
    supplierCostMinor: 4500,
    supplierShippingMinor: 700,
    otherCostMinor: 200,
    description: "Bburago's 1:18 Lamborghini Aventador LP700-4 in yellow, a large-scale supercar display model with opening features and strong shelf presence. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:18"], ["Manufacturer code", "18-11033"], ["Vehicle", "Lamborghini Aventador LP700-4"], ["Color", "Yellow"], ["Market reference", "Amazon reference price observed at $64.43"]],
    stockStatus: "in_stock",
  },
  {
    title: "Hot Wheels Ferrari F12berlinetta red 2013 HW Showroom",
    slug: "hot-wheels-ferrari-f12berlinetta-red-2013",
    categorySlug: "hot-wheels",
    scale: "1:64",
    manufacturer: "Hot Wheels",
    brand: "Ferrari",
    image: "ferrari-f12-hotwheels.webp",
    supplierProductUrl: "https://carmobdiecast.com/products/hot-wheels-2013-ferrari-f12berlinetta-red-hw-showroom-new-for-2013-174-250",
    supplierCostMinor: 950,
    supplierShippingMinor: 249,
    otherCostMinor: 100,
    description: "The first-release red Hot Wheels Ferrari F12berlinetta from the 2013 HW Showroom series — a compact licensed Ferrari miniature with growing collector interest. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:64"], ["Series", "2013 HW Showroom"], ["Collector number", "174/250"], ["Vehicle", "Ferrari F12berlinetta"], ["Market reference", "Specialist diecast listings commonly around $22.99–$25.89"]],
    stockStatus: "limited",
  },
  {
    title: "Hot Wheels Ferrari 250 GTO red 1:64",
    slug: "hot-wheels-ferrari-250-gto-red-1-64",
    categorySlug: "hot-wheels",
    scale: "1:64",
    manufacturer: "Hot Wheels",
    brand: "Ferrari",
    image: "ferrari-250gto-hotwheels.webp",
    supplierProductUrl: "https://www.amazon.com/s?k=Hot+Wheels+Ferrari+250+GTO+1%3A64",
    supplierCostMinor: 800,
    supplierShippingMinor: 250,
    otherCostMinor: 100,
    description: "A compact Hot Wheels interpretation of the legendary Ferrari 250 GTO — one of the most recognizable classic racing silhouettes in diecast collecting. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:64"], ["Vehicle", "Ferrari 250 GTO"], ["Manufacturer", "Hot Wheels"], ["Format", "Mainline collectible diecast"]],
    stockStatus: "limited",
  },
  {
    title: "Hot Wheels Lamborghini Gallardo black 1:64",
    slug: "hot-wheels-lamborghini-gallardo-black-1-64",
    categorySlug: "hot-wheels",
    scale: "1:64",
    manufacturer: "Hot Wheels",
    brand: "Lamborghini",
    image: "lamborghini-gallardo-hotwheels.webp",
    supplierProductUrl: "https://www.amazon.com/s?k=Hot+Wheels+Lamborghini+Gallardo+black",
    supplierCostMinor: 550,
    supplierShippingMinor: 200,
    otherCostMinor: 75,
    description: "A black Hot Wheels Lamborghini Gallardo miniature, ideal for 1:64 Lamborghini lineups and compact supercar displays. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:64"], ["Vehicle", "Lamborghini Gallardo"], ["Color", "Black"], ["Manufacturer", "Hot Wheels"]],
    stockStatus: "in_stock",
  },
  {
    title: "Welly Toyota Yaris red 1:43 diecast",
    slug: "welly-toyota-yaris-red-1-43",
    categorySlug: "diecast-model-cars",
    scale: "1:43",
    manufacturer: "Welly",
    brand: "Toyota",
    image: "toyota-yaris-welly.jpg",
    supplierProductUrl: "https://www.ebay.com/itm/801002504770",
    supplierCostMinor: 1200,
    supplierShippingMinor: 300,
    otherCostMinor: 93,
    description: "A 1:43 scale Toyota Yaris diecast by Welly, sized for desk displays and everyday-car collections. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:43"], ["Vehicle", "Toyota Yaris"], ["Manufacturer", "Welly"], ["Market reference", "Comparable new listings observed around $25.93"]],
    stockStatus: "in_stock",
  },
  {
    title: "Red Bull NASCAR diecast stock car",
    slug: "red-bull-nascar-diecast-stock-car",
    categorySlug: "diecast-model-cars",
    scale: "1:64",
    manufacturer: "Lionel Racing",
    brand: "NASCAR · Red Bull",
    image: "nascar-redbull-diecast.jpg",
    supplierProductUrl: "https://www.amazon.com/s?k=Red+Bull+NASCAR+diecast+1%3A64",
    supplierCostMinor: 850,
    supplierShippingMinor: 250,
    otherCostMinor: 100,
    description: "A Red Bull-liveried NASCAR diecast stock car for motorsport shelves and racing miniature collections. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1:64 class"], ["Livery", "Red Bull racing"], ["Format", "NASCAR diecast stock car"], ["Display type", "Motorsport miniature"]],
    stockStatus: "in_stock",
  },
  {
    title: "Good Smile Company Hatsune Miku Greatest Idol Ver. 1/8",
    slug: "gsc-hatsune-miku-greatest-idol-ver-1-8",
    categorySlug: "anime-figures",
    scale: "1/8",
    manufacturer: "Good Smile Company",
    brand: "Vocaloid · Hatsune Miku",
    image: "hatsune-miku-greatest-idol.jpg",
    supplierProductUrl: "https://www.goodsmile.com/en/product/2979/Hatsune+Miku+Greatest+Idol+Ver.",
    supplierCostMinor: 24500,
    supplierShippingMinor: 3000,
    otherCostMinor: 1000,
    description: "Good Smile Company's 1/8 Hatsune Miku Greatest Idol Ver., based on Yoshiyuki Sadamoto's album illustration — a dynamic centerpiece figure for Vocaloid collectors. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Scale", "1/8"], ["Height", "Approximately 200 mm"], ["Manufacturer", "Good Smile Company"], ["Character", "Hatsune Miku"], ["Market reference", "Current collector listings vary widely, with specialist shops around $295 and market trackers higher"]],
    stockStatus: "limited",
  },
  {
    title: "Hatsune Miku FamilyMart prize figure",
    slug: "hatsune-miku-familymart-prize-figure",
    categorySlug: "anime-figures",
    scale: "Prize figure",
    manufacturer: "FamilyMart prize line",
    brand: "Vocaloid · Hatsune Miku",
    image: "hatsune-miku-family-mart.jpg",
    supplierProductUrl: "https://www.amazon.com/s?k=Hatsune+Miku+FamilyMart+prize+figure",
    supplierCostMinor: 1800,
    supplierShippingMinor: 600,
    otherCostMinor: 150,
    description: "A cheerful Hatsune Miku prize-figure style collectible with compact display presence and bright character color. Demonstration catalogue listing for the Tessaro showroom.",
    specifications: [["Character", "Hatsune Miku"], ["Figure type", "Prize-style fixed pose"], ["Series", "Vocaloid"], ["Display type", "Compact anime collectible"]],
    stockStatus: "in_stock",
  },
];

let created = 0;
for (const product of products) {
  if (db.prepare("SELECT id FROM shop_products WHERE slug = ?").get(product.slug)) continue;
  const { productId } = createManualProductDraft(
    {
      title: product.title,
      slug: product.slug,
      description: product.description,
      categorySlug: product.categorySlug,
      scale: product.scale,
      manufacturer: product.manufacturer,
      brand: product.brand,
      supplierName: "Tessaro demonstration sourcing desk",
      supplierType: "manual",
      supplierProductUrl: product.supplierProductUrl,
      supplierCostMinor: product.supplierCostMinor,
      supplierShippingMinor: product.supplierShippingMinor,
      otherCostMinor: product.otherCostMinor,
      costCurrency: "USD",
      availabilityState: "available",
      stockQuantity: product.stockStatus === "limited" ? 2 : 8,
      shipsTo: ["LK", "US"],
      deliveryMinDays: 12,
      deliveryMaxDays: 28,
      destinations: [
        { countryCode: "LK", shippingCostMinor: product.supplierShippingMinor, currency: "USD", deliveryMinDays: 12, deliveryMaxDays: 28, notes: "Demonstration destination row; replace with owner-verified parcel evidence before live selling." },
        { countryCode: "US", shippingCostMinor: product.supplierShippingMinor + 600, currency: "USD", deliveryMinDays: 10, deliveryMaxDays: 24, notes: "Demonstration destination row; replace with owner-verified parcel evidence before live selling." },
      ],
      verificationNotes: "Demonstration catalogue seed based on real product identities, market-reference pricing research and openly sourced photographs. Owner must re-verify inventory, fulfillment source, rights and delivery facts before live commerce.",
      authenticityStatus: product.manufacturer === "FamilyMart prize line" ? "unverified" : "genuine_evidence",
      authenticityNotes: "Real brand/product identity used for demonstration. Listing is not represented as live inventory until owner verification.",
      images: [{ url: `/uploads/products/${product.image}`, alt: product.title, sourceType: "licensed", rightsStatus: "licensed" }],
      variants: [{
        sku: `TES-${product.slug.split("-").map((part) => part[0]).join("").slice(0, 8).toUpperCase()}-01`,
        name: "Standard collector condition",
        attributes: { condition: "new or collector-grade demo representation" },
        stockStatus: product.stockStatus,
      }],
      specifications: product.specifications.map(([name, value], index) => ({ name, value, sortOrder: index })),
    },
    admin,
    db,
  );
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, note: "Demo seed approval — replace with real owner verification before live selling", actor: admin, db });
  }
  created += 1;
}

console.log(`Tessaro demo seed complete: ${created} new products published (${products.length} total definitions).`);

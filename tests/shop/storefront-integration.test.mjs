import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const { createPricingRule } = require(path.join(compiledDir, "lib/shop/pricing.js"));
const {
  createManualProductDraft,
  transitionProductStatus,
  listPublishedProducts,
  countPublishedProducts,
  listPublicCatalogFacets,
  listRelatedProducts,
  getPublishedProductBySlug,
} = require(path.join(compiledDir, "lib/shop/catalog.js"));
const {
  addCartItem,
  getCartDTO,
  getOrCreateCart,
  listCompareProducts,
  listRecentlyViewedProducts,
  listWishlistProducts,
  recordRecentlyViewed,
  saveCompareItem,
  saveWishlistItem,
} = require(path.join(compiledDir, "lib/shop/cart.js"));
const { createShippingZone, createShippingRate, setFxRate } = require(path.join(compiledDir, "lib/shop/shipping.js"));
const {
  decorateCartForStorefront,
  decorateProductForStorefront,
  listPublicCategories,
  listPublicCountries,
  publicDestinationForProduct,
  publicLocalization,
} = require(path.join(compiledDir, "lib/shop/storefront.js"));

const admin = {
  id: 1,
  email: "owner@example.com",
  username: "owner",
  pro: 1,
  role: "owner",
  avatar: null,
  bio: "",
};

test("storefront taxonomy, filters, localization, destination messaging, cart/wishlist/recent/compare privacy", () => {
  const db = getDb();
  db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, ?, 'owner', 1)").run(
    "owner@example.com",
    "owner",
    "test-only",
  );

  const categoryNames = listPublicCategories(db).map((category) => category.slug);
  for (const slug of [
    "diecast-model-cars",
    "hot-wheels",
    "miniature-cars",
    "anime-figures",
    "anime-merchandise",
    "movie-collectibles",
    "gaming-collectibles",
    "fictional-vehicles",
    "collectors-accessories",
  ]) {
    assert.ok(categoryNames.includes(slug), `missing category ${slug}`);
  }
  assert.equal(listPublicCategories(db).find((category) => category.slug === "hot-wheels").productCount, 0);
  assert.ok(listPublicCountries(db).some((country) => country.code === "LK" && country.supported === false));

  createPricingRule(
    { productId: null, profitType: "fixed", fixedProfitMinor: 700, minimumProfitMinor: 500, roundingIncrementMinor: 100, roundingMode: "up", targetCurrency: "USD", active: true },
    admin.id,
    db,
  );
  setFxRate(
    { baseCurrency: "USD", targetCurrency: "LKR", rate: "300", source: "storefront integration test manual rate", fetchedAt: new Date().toISOString() },
    admin,
    db,
  );

  const { productId } = createManualProductDraft(
    {
      title: "Storefront Verified Porsche Miniature",
      description: "Explicit isolated storefront test record",
      categorySlug: "miniature-cars",
      categoryName: "Miniature Cars",
      scale: "1:64",
      manufacturer: "Storefront Test Manufacturer",
      brand: "Porsche",
      supplierName: "Verified Supplier",
      supplierType: "aliexpress",
      supplierProductUrl: "https://www.aliexpress.com/item/2234567890.html",
      supplierCostMinor: 1017,
      supplierShippingMinor: 211,
      otherCostMinor: 83,
      costCurrency: "USD",
      availabilityState: "available",
      shipsTo: ["US"],
      deliveryMinDays: 12,
      deliveryMaxDays: 24,
      destinations: [{ countryCode: "US", shippingCostMinor: 313, currency: "USD", deliveryMinDays: 15, deliveryMaxDays: 30, notes: "test verified" }],
      verificationNotes: "Explicit isolated storefront integration test verification",
      images: [{ url: "/uploads/products/storefront-test.jpg", alt: "Storefront test product" }],
      variants: [{ sku: "STOREFRONT-TEST-1", name: "Silver", attributes: { color: "silver" }, stockStatus: "in_stock" }],
      specifications: [{ name: "Scale", value: "1:64" }, { name: "Vehicle type", value: "Miniature car" }],
    },
    admin,
    db,
  );
  for (const action of ["rights_verified", "authenticity_verified", "approved", "published"]) {
    transitionProductStatus({ productId, action, actor: admin, db });
  }

  const publicProduct = getPublishedProductBySlug("storefront-verified-porsche-miniature", db);
  assert.ok(publicProduct);
  assert.equal(publicProduct.price.amountMinor, 2100);
  assert.equal(listPublishedProducts({ query: "Porsche", db }).length, 1);
  assert.equal(listPublishedProducts({ scale: "1:64", manufacturer: "Storefront Test Manufacturer", brand: "Porsche", availability: "available", db }).length, 1);
  assert.equal(listPublishedProducts({ query: "does-not-exist", db }).length, 0);
  assert.equal(countPublishedProducts({ categorySlug: "miniature-cars", db }), 1);
  assert.ok(listPublicCatalogFacets(db).scales.includes("1:64"));
  assert.equal(listRelatedProducts(publicProduct, 4, db).length, 0);
  assert.equal(listPublicCategories(db).find((category) => category.slug === "miniature-cars").productCount, 1);

  const zoneId = createShippingZone(
    { name: "United States test zone", importDutyNotice: "Test duties/taxes may apply.", countryCodes: ["US"] },
    admin,
    db,
  );
  createShippingRate(
    { zoneId, name: "Verified tracked international", minDeliveryDays: 10, maxDeliveryDays: 25, priceMinor: 999, currency: "USD" },
    admin,
    db,
  );

  const preference = { countryCode: "US", currency: "LKR" };
  const destination = publicDestinationForProduct(productId, "US", "LKR", db);
  assert.equal(destination.zoneStatus, "supported");
  assert.equal(destination.productDeliveryStatus, "verified");
  assert.deepEqual(destination.deliveryEstimate, { minDays: 15, maxDays: 30 });
  assert.equal(destination.customerShippingRate.price.currency, "LKR");
  assert.equal(destination.customerShippingRate.price.amountMinor, 299700);
  assert.equal(destination.importDutyNotice, "Test duties/taxes may apply.");

  const unsupported = publicDestinationForProduct(productId, "GB", "USD", db);
  assert.equal(unsupported.zoneStatus, "unsupported");
  assert.equal(unsupported.deliveryEstimate, null);
  assert.equal(unsupported.customerShippingRate, null);

  const decorated = decorateProductForStorefront(publicProduct, preference, db);
  assert.equal(decorated.displayPrice.currency, "LKR");
  assert.equal(decorated.displayPrice.amountMinor, 660000);
  assert.equal(decorated.priceDestinationCountryCode, "US");
  assert.equal(decorated.displayPrice.conversionApplied, true);
  assert.equal(decorated.destination.productDeliveryStatus, "verified");
  const serialized = JSON.stringify(decorated);
  for (const forbidden of ["supplierCost", "supplierShipping", "supplierProductUrl", "profitMinor", "marginBp", "rawPayload"]) {
    assert.equal(serialized.includes(forbidden), false, `${forbidden} leaked in storefront product`);
  }

  const localization = publicLocalization(preference, db);
  assert.equal(localization.preference.currency, "LKR");
  assert.ok(localization.currencies.some((currency) => currency.code === "LKR"));
  assert.ok(localization.fxRates.some((rate) => rate.baseCurrency === "USD" && rate.targetCurrency === "LKR"));
  assert.equal(localization.countries.find((country) => country.code === "US").supported, true);
  assert.equal(localization.countries.find((country) => country.code === "GB").supported, false);

  const cart = getOrCreateCart({ userId: admin.id, currency: "USD", db });
  addCartItem({ cartId: cart.id, productId, variantId: publicProduct.variants[0].id, quantity: 2, db });
  addCartItem({ cartId: cart.id, productId, variantId: publicProduct.variants[0].id, quantity: 1, db });
  const cartDto = getCartDTO(cart.id, db);
  assert.equal(cartDto.items.length, 1);
  assert.equal(cartDto.items[0].quantity, 3);
  assert.equal(cartDto.subtotal.amountMinor, 6300);
  assert.equal(cartDto.items[0].imageUrl, "/uploads/products/storefront-test.jpg");
  const decoratedCart = decorateCartForStorefront(cartDto, preference, db);
  assert.equal(decoratedCart.displaySubtotal.currency, "LKR");
  assert.equal(decoratedCart.displaySubtotal.amountMinor, 1980000);
  assert.equal(decoratedCart.priceDestinationCountryCode, "US");
  assert.equal(JSON.stringify(decoratedCart).includes("supplier"), false);

  assert.throws(
    () => addCartItem({ cartId: cart.id, productId, variantId: null, quantity: 1, db }),
    /variant is required/,
  );

  saveWishlistItem({ userId: admin.id, productId, db });
  saveCompareItem({ userId: admin.id, productId, db });
  recordRecentlyViewed({ userId: admin.id, productId, db });
  assert.equal(listWishlistProducts({ userId: admin.id, db })[0].id, productId);
  assert.equal(listCompareProducts({ userId: admin.id, db })[0].id, productId);
  assert.equal(listRecentlyViewedProducts({ userId: admin.id, db })[0].id, productId);
});

import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { getDb } from "../db";
import { displayPublicMoney } from "./display";
import { assertNoPrivateFields } from "./dto";
import { assertNoConfiguredSupplierName } from "./privacy";
import { calculateProductPrice, selectSupplyForProduct } from "./pricing";
import type {
  PublicCartDTO,
  PublicCategoryDTO,
  PublicCountryDTO,
  PublicDestinationDTO,
  PublicDisplayMoneyDTO,
  PublicLocalizationDTO,
  PublicProductDTO,
  StorefrontCartDTO,
  StorefrontProductDTO,
} from "./types";

export interface ShopDisplayPreference {
  countryCode: string | null;
  currency: string;
}

/** Legacy rows predate input validation; output must still fail closed on exact supplier-name paste-ins. */
function assertPublicShippingTextSafe(db: DatabaseSync, value: string | null | undefined, label: string): void {
  if (!value) return;
  const supplierNames = (db.prepare("SELECT name FROM shop_suppliers").all() as Array<{ name: string }>).map((row) => row.name);
  assertNoConfiguredSupplierName(value, label, supplierNames);
}

export function listPublicCategories(db: DatabaseSync = getDb()): PublicCategoryDTO[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description,
              (SELECT COUNT(*) FROM shop_products p
                WHERE p.category_id = c.id AND p.status = 'published'
                  AND p.content_rights_status IN ('approved','licensed','supplier_provided')) AS product_count
       FROM shop_categories c
       WHERE c.is_active = 1
       ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC`,
    )
    .all() as Array<{ id: number; slug: string; name: string; description: string; product_count: number }>;
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    productCount: Number(row.product_count),
  }));
}

export function getPublicCategory(slug: string, db: DatabaseSync = getDb()): PublicCategoryDTO | null {
  return listPublicCategories(db).find((category) => category.slug === slug) ?? null;
}

export function listPublicCurrencies(db: DatabaseSync = getDb()): PublicLocalizationDTO["currencies"] {
  return (db
    .prepare(
      `SELECT code, name, symbol, minor_units FROM shop_currencies
       WHERE is_active = 1 ORDER BY code ASC`,
    )
    .all() as Array<{ code: string; name: string; symbol: string; minor_units: number }>).map((row) => ({
    code: row.code,
    name: row.name,
    symbol: row.symbol,
    minorUnits: row.minor_units,
  }));
}

export function listPublicFxRates(db: DatabaseSync = getDb()): PublicLocalizationDTO["fxRates"] {
  return (db
    .prepare(
      `SELECT base_currency, target_currency, rate
       FROM shop_fx_rates WHERE active = 1
       ORDER BY base_currency, target_currency, fetched_at DESC`,
    )
    .all() as Array<{
    base_currency: string;
    target_currency: string;
    rate: string;
  }>).map((row) => ({
    baseCurrency: row.base_currency,
    targetCurrency: row.target_currency,
    rate: row.rate,
  }));
}

/** Country directory plus explicit zone/rate facts. Directory presence alone is not delivery support. */
export function listPublicCountries(db: DatabaseSync = getDb()): PublicCountryDTO[] {
  const countries = db
    .prepare(
      `SELECT code, name, region FROM shop_countries
       WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC`,
    )
    .all() as Array<{ code: string; name: string; region: string }>;
  return countries.map((country) => {
    const zone = db
      .prepare(
        `SELECT z.id, z.name, z.import_duty_notice
         FROM shop_shipping_zone_countries zc
         JOIN shop_shipping_zones z ON z.id = zc.zone_id
         WHERE zc.country_code = ? AND z.active = 1`,
      )
      .get(country.code) as { id: number; name: string; import_duty_notice: string } | undefined;
    const rates = zone
      ? (db
          .prepare(
            `SELECT id, name, min_delivery_days, max_delivery_days, price_minor, currency
             FROM shop_shipping_rates WHERE zone_id = ? AND active = 1
             ORDER BY price_minor ASC, id ASC`,
          )
          .all(zone.id) as Array<{
          id: number;
          name: string;
          min_delivery_days: number | null;
          max_delivery_days: number | null;
          price_minor: number;
          currency: string;
        }>)
      : [];
    if (zone) {
      assertPublicShippingTextSafe(db, zone.name, "Shipping zone name");
      assertPublicShippingTextSafe(db, zone.import_duty_notice, "Import duty notice");
    }
    for (const rate of rates) assertPublicShippingTextSafe(db, rate.name, "Shipping rate name");
    return {
      code: country.code,
      name: country.name,
      region: country.region,
      supported: Boolean(zone && rates.length > 0),
      zoneName: zone?.name ?? null,
      importDutyNotice: zone?.import_duty_notice || null,
      shippingRates: rates.map((rate) => ({
        id: rate.id,
        name: rate.name,
        price: { amountMinor: rate.price_minor, currency: rate.currency },
        minDeliveryDays: rate.min_delivery_days,
        maxDeliveryDays: rate.max_delivery_days,
      })),
    };
  });
}

function destinationZone(countryCode: string, db: DatabaseSync) {
  return db
    .prepare(
      `SELECT z.id, z.name, z.import_duty_notice
       FROM shop_shipping_zone_countries zc
       JOIN shop_shipping_zones z ON z.id = zc.zone_id
       WHERE zc.country_code = ? AND z.active = 1`,
    )
    .get(countryCode) as { id: number; name: string; import_duty_notice: string } | undefined;
}

function cheapestZoneRate(zoneId: number, db: DatabaseSync) {
  return db
    .prepare(
      `SELECT id, name, min_delivery_days, max_delivery_days, price_minor, currency
       FROM shop_shipping_rates WHERE zone_id = ? AND active = 1
       ORDER BY price_minor ASC, id ASC LIMIT 1`,
    )
    .get(zoneId) as
    | {
        id: number;
        name: string;
        min_delivery_days: number | null;
        max_delivery_days: number | null;
        price_minor: number;
        currency: string;
      }
    | undefined;
}

type DeliveryFact = { delivery_min_days: number | null; delivery_max_days: number | null };

/**
 * Select supply exactly as checkout pricing does. Exact variant rows win over
 * generic product rows; destination evidence must belong to that selected row.
 * In particular, a generic parent destination must never make an exact variant
 * supply row appear deliverable when checkout will reject it.
 */
function checkoutSupplyIdForVariant(productId: number, variantId: number | null, db: DatabaseSync): number | null {
  return selectSupplyForProduct(db, productId, variantId)?.id ?? null;
}

function verifiedDestinationForSupply(supplyId: number, countryCode: string, db: DatabaseSync): DeliveryFact | undefined {
  return db
    .prepare(
      `SELECT delivery_min_days, delivery_max_days
       FROM shop_product_supply_destinations
       WHERE supply_id = ? AND country_code = ? AND verified_at IS NOT NULL
       ORDER BY id DESC LIMIT 1`,
    )
    .get(supplyId, countryCode) as DeliveryFact | undefined;
}

function variantDeliveryTruth(productId: number, countryCode: string, db: DatabaseSync) {
  const variants = db
    .prepare("SELECT id FROM shop_product_variants WHERE product_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC")
    .all(productId) as Array<{ id: number }>;
  const selections: Array<{ key: string; fact: DeliveryFact | undefined }> = [];
  if (variants.length === 0) {
    const supplyId = checkoutSupplyIdForVariant(productId, null, db);
    selections.push({ key: "base", fact: supplyId ? verifiedDestinationForSupply(supplyId, countryCode, db) : undefined });
  } else {
    for (const variant of variants) {
      const supplyId = checkoutSupplyIdForVariant(productId, variant.id, db);
      selections.push({
        key: String(variant.id),
        fact: supplyId ? verifiedDestinationForSupply(supplyId, countryCode, db) : undefined,
      });
    }
  }
  const variantDelivery = Object.fromEntries(
    selections
      .filter((selection) => selection.key !== "base")
      .map((selection) => [selection.key, {
        status: selection.fact ? "verified" : "unverified",
        deliveryEstimate: selection.fact
          ? { minDays: selection.fact.delivery_min_days, maxDays: selection.fact.delivery_max_days }
          : null,
      }]),
  ) as Record<string, { status: "verified" | "unverified"; deliveryEstimate: { minDays: number | null; maxDays: number | null } | null }>;
  const allVerified = selections.length > 0 && selections.every((selection) => Boolean(selection.fact));
  const verifiedFacts = selections.map((selection) => selection.fact).filter((fact): fact is DeliveryFact => Boolean(fact));
  const anyVerified = verifiedFacts.length > 0;
  const variantCount = selections.filter((selection) => selection.key !== "base").length;
  const aggregate = allVerified
    ? {
        delivery_min_days: verifiedFacts.every((fact) => fact.delivery_min_days !== null)
          ? Math.min(...verifiedFacts.map((fact) => fact.delivery_min_days as number))
          : null,
        delivery_max_days: verifiedFacts.every((fact) => fact.delivery_max_days !== null)
          ? Math.max(...verifiedFacts.map((fact) => fact.delivery_max_days as number))
          : null,
      }
    : undefined;
  return { allVerified, anyVerified, variantCount, aggregate, variantDelivery };
}

/**
 * Customer-safe destination messaging. It exposes configured customer shipping
 * charges and verified delivery-day facts only; supplier shipping costs remain private.
 */
export function publicDestinationForProduct(
  productId: number | null,
  countryCode: string | null,
  displayCurrency: string,
  db: DatabaseSync = getDb(),
): PublicDestinationDTO {
  if (!countryCode) {
    return {
      countryCode: null,
      zoneStatus: "not_selected",
      productDeliveryStatus: "not_selected",
      deliveryEstimate: null,
      variantDelivery: {},
      customerShippingRate: null,
      importDutyNotice: null,
      message: "Choose a destination country to see whether delivery is supported. No destination is guaranteed until verified.",
    };
  }

  const zone = destinationZone(countryCode, db);
  if (!zone) {
    return {
      countryCode,
      zoneStatus: "unsupported",
      productDeliveryStatus: "unsupported",
      deliveryEstimate: null,
      variantDelivery: {},
      customerShippingRate: null,
      importDutyNotice: null,
      message: "This destination is not currently configured as a supported shipping zone. Checkout must remain unavailable for it.",
    };
  }

  assertPublicShippingTextSafe(db, zone.name, "Shipping zone name");
  assertPublicShippingTextSafe(db, zone.import_duty_notice, "Import duty notice");
  const rate = cheapestZoneRate(zone.id, db);
  if (rate) assertPublicShippingTextSafe(db, rate.name, "Shipping rate name");
  const truth = productId
    ? variantDeliveryTruth(productId, countryCode, db)
    : { allVerified: false, anyVerified: false, variantCount: 0, aggregate: undefined, variantDelivery: {} };
  const productFact = truth.allVerified ? truth.aggregate : undefined;
  const deliveryEstimate = productFact
    ? { minDays: productFact.delivery_min_days, maxDays: productFact.delivery_max_days }
    : null;
  const convertedRate = rate
    ? displayPublicMoney({ amountMinor: rate.price_minor, currency: rate.currency }, displayCurrency, db)
    : null;

  if (!rate) {
    return {
      countryCode,
      zoneStatus: "unsupported",
      productDeliveryStatus: "unsupported",
      deliveryEstimate: null,
      variantDelivery: truth.variantDelivery,
      customerShippingRate: null,
      importDutyNotice: zone.import_duty_notice || null,
      message:
        "This country is assigned to a shipping zone, but no active customer shipping rate is configured. Delivery is not supported or implied and checkout remains unavailable until the administrator configures a rate.",
    };
  }

  return {
    countryCode,
    zoneStatus: "supported",
    productDeliveryStatus: productId
      ? productFact
        ? "verified"
        : truth.variantCount > 0 && truth.anyVerified
          ? "partially_verified"
          : "unverified"
      : "unverified",
    deliveryEstimate,
    variantDelivery: truth.variantDelivery,
    customerShippingRate:
      convertedRate
        ? {
            name: rate.name,
            price: convertedRate,
            minDeliveryDays: rate.min_delivery_days,
            maxDeliveryDays: rate.max_delivery_days,
          }
        : null,
    importDutyNotice: zone.import_duty_notice || null,
    message: productFact
      ? deliveryEstimate?.minDays != null || deliveryEstimate?.maxDays != null
        ? "Delivery estimate is based on verified destination data for every purchasable variant. Import duties and taxes remain the customer's responsibility unless explicitly stated."
        : "Delivery to this destination has been verified for every purchasable variant, but no reliable delivery-day estimate is available yet."
      : truth.variantCount > 0 && truth.anyVerified
        ? "Delivery verification differs by variant for this destination. Select a variant and rely only on its variant-specific status; unsupported variants must not checkout."
        : "This country has a configured shipping zone and customer rate, but delivery for this specific product has not been verified yet. No delivery promise is made.",
  };
}

function verifiedDestinationSellingPrice(
  productId: number,
  variantId: number | null,
  preference: ShopDisplayPreference,
  db: DatabaseSync,
): { amountMinor: number; currency: string } | null {
  if (!preference.countryCode) return null;
  try {
    const price = calculateProductPrice({
      productId,
      variantId,
      destinationCountryCode: preference.countryCode,
      persistSnapshot: false,
      db,
    });
    return { amountMinor: price.sellingPriceMinor, currency: price.targetCurrency };
  } catch {
    // If exact destination facts are missing, checkout must fail closed. The
    // canonical browsing price remains visible with explicit destination truth,
    // but it is never represented as a checkout-supported localized price.
    return null;
  }
}

export function decorateProductForStorefront(
  product: PublicProductDTO,
  preference: ShopDisplayPreference,
  db: DatabaseSync = getDb(),
): StorefrontProductDTO {
  const destination = publicDestinationForProduct(product.id, preference.countryCode, preference.currency, db);
  const localizedBase = verifiedDestinationSellingPrice(product.id, null, preference, db);
  const localizedVariantPrices: Record<string, boolean> = {};
  const variantPrices = Object.fromEntries(
    product.variants.map((variant) => {
      const localized = verifiedDestinationSellingPrice(product.id, variant.id, preference, db);
      localizedVariantPrices[String(variant.id)] = Boolean(localized);
      return [String(variant.id), displayPublicMoney(localized ?? variant.price ?? product.price, preference.currency, db)];
    }),
  );
  const decorated: StorefrontProductDTO = {
    ...product,
    displayPrice: displayPublicMoney(localizedBase ?? product.price, preference.currency, db),
    displayVariantPrices: variantPrices,
    destination,
    priceDestinationCountryCode: preference.countryCode,
    localizedBasePrice: Boolean(localizedBase),
    localizedVariantPrices,
  };
  assertNoPrivateFields(decorated, "payload", true);
  return decorated;
}


/** Sorts decorated products by the exact customer-visible localized display amount. */
export function sortStorefrontProductsByDisplayPrice(
  products: StorefrontProductDTO[],
  direction: "asc" | "desc",
): StorefrontProductDTO[] {
  const missing = direction === "asc" ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  return [...products].sort((left, right) => {
    const a = left.displayPrice?.amountMinor ?? missing;
    const b = right.displayPrice?.amountMinor ?? missing;
    return direction === "asc" ? a - b || left.title.localeCompare(right.title) : b - a || left.title.localeCompare(right.title);
  });
}

export function decorateProductsForStorefront(
  products: PublicProductDTO[],
  preference: ShopDisplayPreference,
  db: DatabaseSync = getDb(),
): StorefrontProductDTO[] {
  return products.map((product) => decorateProductForStorefront(product, preference, db));
}

export function decorateCartForStorefront(
  cart: PublicCartDTO,
  preference: ShopDisplayPreference,
  db: DatabaseSync = getDb(),
): StorefrontCartDTO {
  const localizedUnits = cart.items.map((item) => verifiedDestinationSellingPrice(item.productId, item.variantId, preference, db));
  // Cart pricing must be coherent. If even one item lacks verified exact
  // destination economics, checkout is blocked; showing destination-localized
  // money for the other items beside a destination-neutral total would create
  // the same misleading mixed price state this guard exists to prevent. In
  // that partial case the visible cart intentionally remains entirely
  // destination-neutral and the UI explicitly warns that checkout is blocked.
  const allItemsLocalized =
    cart.items.length > 0 && Boolean(preference.countryCode) && localizedUnits.every((unit) => unit !== null);
  const localizedItems = cart.items.map((item, index) => {
    const unitPrice = allItemsLocalized ? localizedUnits[index]! : item.unitPrice;
    const lineTotal = {
      amountMinor: unitPrice.amountMinor * item.quantity,
      currency: unitPrice.currency,
    };
    return {
      ...item,
      unitPrice,
      lineTotal,
    };
  });
  const localizedSubtotal = {
    amountMinor: localizedItems.reduce((sum, item) => sum + item.lineTotal.amountMinor, 0),
    currency: localizedItems[0]?.lineTotal.currency ?? cart.subtotal.currency,
  };
  const items = localizedItems.map((item) => ({
    ...item,
    displayUnitPrice: displayPublicMoney(item.unitPrice, preference.currency, db) as PublicDisplayMoneyDTO,
    displayLineTotal: displayPublicMoney(item.lineTotal, preference.currency, db) as PublicDisplayMoneyDTO,
  }));
  const displaySubtotal = displayPublicMoney(localizedSubtotal, preference.currency, db) as PublicDisplayMoneyDTO;
  const conversionNotice = displaySubtotal.conversionAvailable
    ? null
    : `No active audited FX rate is configured for ${localizedSubtotal.currency} to ${preference.currency}; amounts remain in ${localizedSubtotal.currency}.`;
  const decorated = {
    ...cart,
    items,
    subtotal: localizedSubtotal,
    displaySubtotal,
    displayCurrency: preference.currency,
    conversionNotice,
    priceDestinationCountryCode: allItemsLocalized ? preference.countryCode : null,
  };
  assertNoPrivateFields(decorated, "payload", true);
  return decorated;
}

export function publicLocalization(preference: ShopDisplayPreference, db: DatabaseSync = getDb()): PublicLocalizationDTO {
  const payload = {
    countries: listPublicCountries(db),
    currencies: listPublicCurrencies(db),
    fxRates: listPublicFxRates(db),
    preference,
  };
  assertNoPrivateFields(payload, "payload", true);
  return payload;
}

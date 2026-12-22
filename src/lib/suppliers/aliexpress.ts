import "server-only";

import { createHash, randomUUID } from "node:crypto";

export interface AliExpressAdapterState {
  enabled: boolean;
  configured: boolean;
  explicitlyEnabled: boolean;
  implementationValidated: boolean;
  imageStorageAuthorized: boolean;
  reason: string;
  missingConfiguration: string[];
  requiredApprovalSteps: string[];
  capabilities: {
    productSearch: "disabled" | "configured_validated";
    productDetail: "disabled" | "configured_validated";
    freightQuery: "disabled" | "configured_validated";
    automaticOrdering: "disabled";
    supplierPayment: "disabled";
  };
}

const REQUIRED_ENV = [
  "ALIEXPRESS_APP_KEY",
  "ALIEXPRESS_APP_SECRET",
  "ALIEXPRESS_ACCESS_TOKEN",
  "ALIEXPRESS_REFRESH_TOKEN",
  "ALIEXPRESS_API_GATEWAY",
] as const;

function truthy(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/**
 * Approved official HTTPS gateway endpoints. These are exact endpoint URLs, not
 * host suffixes: a typo, HTTP scheme, userinfo, non-default port, lookalike or
 * unreviewed path must fail closed before app keys/session tokens are signed.
 * If AliExpress approves a different official endpoint for this application,
 * update this list only after verifying it in the official console.
 */
const APPROVED_OFFICIAL_GATEWAYS = new Set([
  "https://gw.api.taobao.com/router/rest",
  "https://api-sg.aliexpress.com/sync",
]);

export function isApprovedAliExpressGateway(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (url.port && url.port !== "443") return false;
    if (url.search || url.hash) return false;
    return APPROVED_OFFICIAL_GATEWAYS.has(`${url.origin}${url.pathname}`);
  } catch {
    return false;
  }
}

/**
 * Reports official-access readiness. Presence of credentials is deliberately
 * not treated as approval: the owner still needs the Dropshipper permission
 * group, written content-use authorization and test-console validation.
 */
export function getAliExpressAdapterState(): AliExpressAdapterState {
  const missing: string[] = REQUIRED_ENV.filter((name) => !process.env[name]);
  const gatewayApproved = isApprovedAliExpressGateway(process.env.ALIEXPRESS_API_GATEWAY);
  if (process.env.ALIEXPRESS_API_GATEWAY && !gatewayApproved) {
    missing.push("ALIEXPRESS_API_GATEWAY (exact approved HTTPS official endpoint)");
  }
  const explicitlyEnabled = truthy(process.env.ALIEXPRESS_API_ENABLED);
  const implementationValidated = truthy(process.env.ALIEXPRESS_API_VALIDATED);
  const imageStorageAuthorized = truthy(process.env.ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED);
  if (!imageStorageAuthorized) {
    missing.push("ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true (only after written image storage/reuse authorization)");
  }
  const configured = missing.length === 0 && gatewayApproved;
  const enabled = configured && explicitlyEnabled && implementationValidated && imageStorageAuthorized;
  const reason = enabled
    ? "Official AliExpress API credentials are configured and explicitly marked validated. Product discovery/detail/freight requests are still server-only and imported products require administrator approval."
    : "AliExpress API import is disabled because official Dropshipper application approval, API permission scope, content-use authorization, signed credentials, OAuth tokens, gateway/test-console validation, Sri Lanka eligibility, LKR/delivery verification and image/data licensing have not all been confirmed.";
  return {
    enabled,
    configured,
    explicitlyEnabled,
    implementationValidated,
    imageStorageAuthorized,
    reason,
    missingConfiguration: missing,
    requiredApprovalSteps: [
      "Apply through the official AliExpress Open Platform using the owner's real AliExpress account and request the Dropshipper/DS application scenario and API permission group.",
      "Provide the registered user, country/entry type, company or sole-proprietor evidence, legal representative identity, contact details, business scenario and complete the AliExpress Software Developer Data Compliance Assessment Questionnaire.",
      "Confirm in writing whether a Sri Lankan-owned buyer-side dropshipping application is eligible and which content/images/fields may be stored and republished; only after that written authorization exists, set ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true so official API image assets can be copied into FragForge-owned local storage rather than hotlinked.",
      "Set ALIEXPRESS_API_GATEWAY to the exact gateway shown in the approved Open Platform console; validate signed calls in the official test console, then set ALIEXPRESS_API_VALIDATED=true.",
      "Verify Sri Lanka shipping, currency handling, freight and supplier checkout manually or through the approved API before displaying claims.",
      "Keep automatic supplier ordering and supplier payment disabled; fulfillment remains administrator-approved and manual.",
    ],
    capabilities: {
      productSearch: enabled ? "configured_validated" : "disabled",
      productDetail: enabled ? "configured_validated" : "disabled",
      freightQuery: enabled ? "configured_validated" : "disabled",
      automaticOrdering: "disabled",
      supplierPayment: "disabled",
    },
  };
}

/** Parse and validate a pasted product URL locally without fetching it. */
export function parseAliExpressProductUrl(urlValue: string): {
  productId: string | null;
  normalizedUrl: string;
  isAliExpressHost: boolean;
} {
  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    return { productId: null, normalizedUrl: urlValue, isAliExpressHost: false };
  }
  const host = url.hostname.toLowerCase();
  const isAliExpressHost = host === "aliexpress.com" || host.endsWith(".aliexpress.com");
  if (!isAliExpressHost || url.protocol !== "https:") {
    return { productId: null, normalizedUrl: url.toString(), isAliExpressHost: false };
  }
  const match =
    url.pathname.match(/\/item\/(\d+)\.html/i) ??
    url.pathname.match(/\/i\/(\d+)\.html/i) ??
    url.pathname.match(/\/(\d+)\.html/i);
  const productId = match?.[1] ?? url.searchParams.get("productId");
  url.hash = "";
  return { productId, normalizedUrl: url.toString(), isAliExpressHost: true };
}

/**
 * AliExpress/TOP-style MD5 sign helper. Kept pure and testable; callers still
 * need exact approved API parameter names from the official console. Never log
 * the secret or signed parameter bundle in production.
 */
export function signAliExpressParameters(
  parameters: Record<string, string>,
  appSecret: string,
): string {
  const concatenated = Object.keys(parameters)
    .filter((key) => key !== "sign" && parameters[key] !== undefined)
    .sort()
    .map((key) => `${key}${parameters[key]}`)
    .join("");
  return createHash("md5").update(`${appSecret}${concatenated}${appSecret}`, "utf8").digest("hex").toUpperCase();
}

export interface OfficialSearchOptions {
  keywords: string;
  country?: string;
  currency?: string;
  page?: number;
  pageSize?: number;
}

export interface OfficialFreightOptions {
  productId: string;
  skuId?: string;
  quantity: number;
  countryCode: string;
  currency?: string;
}

function flattenObjects(value: unknown, output: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const item of value) flattenObjects(item, output);
    return output;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    output.push(record);
    for (const nested of Object.values(record)) flattenObjects(nested, output);
  }
  return output;
}

function firstString(objects: Array<Record<string, unknown>>, keys: string[]): string | null {
  for (const key of keys) {
    for (const object of objects) {
      const value = object[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return null;
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const match = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    if (match) return Number(match[0]);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["value", "amount", "price", "cent", "min_amount"]) {
      const nested = numericValue(record[key]);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function uniqueNumbers(objects: Array<Record<string, unknown>>, keys: string[]): number[] {
  const values = new Set<number>();
  for (const key of keys) {
    for (const object of objects) {
      if (!(key in object)) continue;
      const value = numericValue(object[key]);
      if (value !== null && value >= 0) values.add(Math.round(value * 100) / 100);
    }
  }
  return [...values];
}

function imageUrlsFromRaw(raw: unknown): string[] {
  const objects = flattenObjects(raw);
  const urls = new Set<string>();
  for (const key of ["image_urls", "imageUrls", "image_url", "imageUrl"]) {
    for (const object of objects) {
      const value = object[key];
      if (typeof value === "string") {
        for (const url of value.split(/[;,\n]/)) {
          const trimmed = url.trim();
          if (/^https:\/\//i.test(trimmed)) urls.add(trimmed);
        }
      } else if (Array.isArray(value)) {
        for (const url of value) {
          if (typeof url === "string" && /^https:\/\//i.test(url)) urls.add(url);
        }
      }
    }
  }
  return [...urls].slice(0, 8);
}


function objectArraysByKey(raw: unknown, keyPredicate: (key: string) => boolean): Array<Record<string, unknown>> {
  const output: Array<Record<string, unknown>> = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (Array.isArray(nested) && keyPredicate(key)) {
        for (const item of nested) {
          if (item && typeof item === "object" && !Array.isArray(item)) output.push(item as Record<string, unknown>);
        }
      }
      visit(nested);
    }
  };
  visit(raw);
  return output;
}

function stringField(object: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = object[key];
    if ((typeof value === "string" || typeof value === "number") && String(value).trim()) return String(value).trim();
  }
  return null;
}

function attributesFromValue(value: unknown): Record<string, string> {
  const attributes: Record<string, string> = {};
  const readAttributeObject = (entry: Record<string, unknown>) => {
    const name = stringField(entry, ["sku_property_name", "skuPropertyName", "property_name", "propertyName", "name", "attr_name", "attrName"]);
    const val = stringField(entry, ["sku_property_value", "skuPropertyValue", "property_value", "propertyValue", "value", "attr_value", "attrValue"]);
    if (name && val) attributes[name] = val;
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item && typeof item === "object" && !Array.isArray(item)) readAttributeObject(item as Record<string, unknown>);
    }
  } else if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if ((typeof nested === "string" || typeof nested === "number") && String(nested).trim()) {
        attributes[key] = String(nested).trim();
      }
    }
  }
  return attributes;
}

function extractOfficialVariants(raw: unknown): NormalizedAliExpressImport["variants"] {
  const candidates = objectArraysByKey(raw, (key) => /sku/i.test(key));
  const variants: NormalizedAliExpressImport["variants"] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const supplierVariantId = stringField(candidate, ["sku_id", "skuId", "sku_id_str", "skuIdStr", "sku_code", "skuCode", "sku", "id"]);
    if (!supplierVariantId || seen.has(supplierVariantId)) continue;
    const attributes = {
      ...attributesFromValue(candidate.sku_properties),
      ...attributesFromValue(candidate.skuProperties),
      ...attributesFromValue(candidate.properties),
      ...attributesFromValue(candidate.attributes),
    };
    // Some official responses place a flattened color/size/style directly on
    // the SKU object. Copy only common variant dimensions, never prices.
    for (const key of ["color", "colour", "size", "style", "material", "version", "model"]) {
      const value = candidate[key];
      if ((typeof value === "string" || typeof value === "number") && String(value).trim()) attributes[key] = String(value).trim();
    }
    const name = Object.values(attributes).join(" / ") || "Configured variant";
    const stockText = `${stringField(candidate, ["stock_status", "stockStatus", "availability", "inventory_status"]) ?? ""}`.toLowerCase();
    const stockNumber = numericValue(candidate.stock ?? candidate.inventory ?? candidate.quantity);
    const stockStatus = stockText.includes("out") || stockNumber === 0
      ? "out_of_stock" as const
      : stockText.includes("limit") || (stockNumber !== null && stockNumber > 0 && stockNumber <= 5)
        ? "limited" as const
        : stockText.includes("pre") ? "preorder" as const : stockNumber !== null && stockNumber > 0 ? "in_stock" as const : "unknown" as const;
    variants.push({
      // Public SKUs are independent FragForge identifiers. Supplier variant
      // identifiers remain only in private supply/import fields and must never
      // become a public correlation handle.
      sku: `FFV-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`,
      name,
      supplierVariantId,
      attributes,
      stockStatus,
    });
    seen.add(supplierVariantId);
    if (variants.length >= 100) break;
  }
  return variants;
}

function extractOfficialSpecifications(raw: unknown): NormalizedAliExpressImport["specifications"] {
  const candidates = objectArraysByKey(raw, (key) => /(?:specification|attribute|property)/i.test(key));
  const specifications: NormalizedAliExpressImport["specifications"] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const name = stringField(candidate, ["attr_name", "attrName", "property_name", "propertyName", "name", "key"]);
    const value = stringField(candidate, ["attr_value", "attrValue", "property_value", "propertyValue", "value"]);
    if (!name || !value) continue;
    const fingerprint = `${name.toLowerCase()}\0${value.toLowerCase()}`;
    if (seen.has(fingerprint)) continue;
    specifications.push({ name, value });
    seen.add(fingerprint);
    if (specifications.length >= 100) break;
  }
  return specifications;
}

export interface AliExpressApiImageAsset {
  url: string;
  alt: string;
  sourceType: "api";
  sourceUrl: string;
  rightsStatus: "unverified";
}

export interface NormalizedAliExpressImport {
  title: string;
  description: string;
  categorySlug: string;
  supplierName: string;
  supplierType: "aliexpress";
  supplierProductUrl: string;
  supplierItemId: string;
  supplierCostMinor: number;
  supplierShippingMinor: number;
  costCurrency: string;
  availabilityState: "unknown";
  shipsTo: string[];
  deliveryMinDays?: number;
  deliveryMaxDays?: number;
  verificationNotes: string;
  authenticityStatus: "unverified";
  authenticityNotes: string;
  /** Raw official API asset references pending the explicitly authorized controlled-copy step. Never valid public image URLs. */
  sourceImages: AliExpressApiImageAsset[];
  variants: Array<{
    sku: string;
    name: string;
    supplierVariantId?: string;
    attributes: Record<string, string>;
    stockStatus: "unknown" | "in_stock" | "out_of_stock" | "limited" | "preorder";
  }>;
  specifications: Array<{ name: string; value: string }>;
  destinations: Array<{
    countryCode: string;
    shippingCostMinor: number;
    currency: string;
    deliveryMinDays?: number;
    deliveryMaxDays?: number;
    notes: string;
  }>;
}

/**
 * Conservative normalization of official API payloads into a *pending draft*.
 * It never guesses missing facts: if exactly one unambiguous sale/freight value
 * cannot be extracted the import fails and the administrator must use manual
 * paste-and-verify instead. Payload shape differences therefore fail closed.
 */
export function normalizeAliExpressOfficialImport(options: {
  detailPayload: unknown;
  freightPayload: unknown;
  productUrl: string;
  productId: string;
  countryCode: string;
  currency: string;
  categorySlug?: string;
}): NormalizedAliExpressImport {
  const detailObjects = flattenObjects(options.detailPayload);
  const freightObjects = flattenObjects(options.freightPayload);
  const title = firstString(detailObjects, ["subject", "product_title", "title", "productTitle"]);
  const supplierName = firstString(detailObjects, ["store_name", "storeName", "shop_name", "shopName", "seller_name"]);
  if (!title || !supplierName) {
    throw new Error("Official API payload did not expose an unambiguous product title and supplier/store name; manual verification is required");
  }

  const salePrices = uniqueNumbers(detailObjects, ["offer_sale_price", "sale_price", "sku_price", "target_sale_price", "app_sale_price"]);
  if (salePrices.length !== 1) {
    throw new Error("Official API payload did not expose exactly one unambiguous sale price; no buying price was inferred");
  }
  const freightPrices = uniqueNumbers(freightObjects, ["freight_amount", "shipping_fee", "shipping_cost", "freightAmount", "shippingFee"]);
  if (freightPrices.length !== 1) {
    throw new Error("Official freight response did not expose exactly one unambiguous destination shipping cost; no shipping cost was inferred");
  }
  const costCurrency = firstString(detailObjects, ["currency", "target_currency", "currency_code"]) ?? options.currency;
  if (!/^[A-Z]{3}$/.test(costCurrency)) throw new Error("Official API currency was absent or invalid");

  const deliveryValues = uniqueNumbers(freightObjects, ["delivery_days", "deliveryDays", "estimated_delivery_days", "ship_to_days"]);
  const minDays = deliveryValues.length ? Math.min(...deliveryValues) : undefined;
  const maxDays = deliveryValues.length ? Math.max(...deliveryValues) : undefined;
  const sourceImages = imageUrlsFromRaw(options.detailPayload).map((url, index) => ({
    url,
    alt: `${title} official API image ${index + 1}`,
    sourceType: "api" as const,
    sourceUrl: options.productUrl,
    rightsStatus: "unverified" as const,
  }));

  return {
    title,
    description: "",
    categorySlug: options.categorySlug ?? "diecast-model-cars",
    supplierName,
    supplierType: "aliexpress",
    supplierProductUrl: options.productUrl,
    supplierItemId: options.productId,
    supplierCostMinor: Math.round(salePrices[0] * 100),
    supplierShippingMinor: Math.round(freightPrices[0] * 100),
    costCurrency,
    availabilityState: "unknown",
    shipsTo: [options.countryCode],
    deliveryMinDays: minDays,
    deliveryMaxDays: maxDays,
    verificationNotes: `Created from official AliExpress API detail/freight responses for product ${options.productId} and destination ${options.countryCode}. This is still an unapproved draft: the administrator must independently verify variants, exact SKU pricing, stock, delivery, authenticity/IP and content/image rights before publication.`,
    authenticityStatus: "unverified",
    authenticityNotes: "Official API presence is not evidence of brand licensing or resale rights.",
    sourceImages,
    variants: extractOfficialVariants(options.detailPayload),
    specifications: extractOfficialSpecifications(options.detailPayload),
    destinations: [{
      countryCode: options.countryCode,
      shippingCostMinor: Math.round(freightPrices[0] * 100),
      currency: costCurrency,
      deliveryMinDays: minDays,
      deliveryMaxDays: maxDays,
      notes: "Official API freight response; administrator confirmation still required before publication.",
    }],
  };
}

/**
 * Minimal official Open Platform client. It is impossible to enable merely by
 * compiling the code: credentials, the exact approved gateway and an explicit
 * post-test-console validation flag are all required. This client performs no
 * scraping and never exposes credentials or raw supplier payloads to callers.
 */
export class AliExpressOfficialClient {
  private readonly state = getAliExpressAdapterState();

  private readonly gateway: string | undefined;
  private readonly appKey: string | undefined;
  private readonly appSecret: string | undefined;
  private readonly accessToken: string | undefined;

  constructor(options: {
    gateway?: string;
    appKey?: string;
    appSecret?: string;
    accessToken?: string;
  } = {}) {
    this.gateway = options.gateway ?? process.env.ALIEXPRESS_API_GATEWAY;
    this.appKey = options.appKey ?? process.env.ALIEXPRESS_APP_KEY;
    this.appSecret = options.appSecret ?? process.env.ALIEXPRESS_APP_SECRET;
    this.accessToken = options.accessToken ?? process.env.ALIEXPRESS_ACCESS_TOKEN;
  }

  assertEnabled(): void {
    if (!this.state.enabled) {
      throw new Error(
        `${this.state.reason} Missing configuration: ${this.state.missingConfiguration.join(", ") || "none"}.`,
      );
    }
  }

  private async signedRequest<T>(
    method: string,
    apiParameters: Record<string, string | number | undefined>,
  ): Promise<T> {
    this.assertEnabled();
    if (!this.gateway || !this.appKey || !this.appSecret) throw new Error("AliExpress API configuration incomplete");
    if (!isApprovedAliExpressGateway(this.gateway)) {
      throw new Error("AliExpress API gateway is not an exact approved HTTPS official endpoint; refusing to disclose signed credentials");
    }
    const parameters: Record<string, string> = {
      method,
      app_key: this.appKey,
      timestamp: new Date().toISOString().replace("T", " ").slice(0, 19),
      format: "json",
      v: "2.0",
      sign_method: "md5",
    };
    if (this.accessToken) parameters.session = this.accessToken;
    for (const [key, value] of Object.entries(apiParameters)) {
      if (value !== undefined) parameters[key] = String(value);
    }
    parameters.sign = signAliExpressParameters(parameters, this.appSecret);

    const response = await fetch(this.gateway, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(parameters),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`AliExpress API request failed with HTTP ${response.status}`);
    const payload = (await response.json()) as T;
    return payload;
  }

  /** Official DS discovery API. Result is raw server-side JSON and must be normalized into a pending draft only. */
  async searchProducts(options: OfficialSearchOptions): Promise<unknown> {
    return this.signedRequest("aliexpress.ds.text.search", {
      keywords: options.keywords,
      country: options.country,
      currency: options.currency,
      page_no: options.page,
      page_size: options.pageSize,
    });
  }

  /** Official DS product detail API. Raw payloads must be stored only as permitted by written authorization. */
  async getProduct(productId: string, options: { country?: string; currency?: string } = {}): Promise<unknown> {
    if (!/^\d+$/.test(productId)) throw new Error("AliExpress product id must be numeric");
    return this.signedRequest("aliexpress.ds.product.get", {
      product_id: productId,
      country: options.country,
      target_currency: options.currency,
    });
  }

  /** Official DS freight query; exact parameter names must be confirmed in the approved console before production use. */
  async queryFreight(options: OfficialFreightOptions): Promise<unknown> {
    if (!/^\d+$/.test(options.productId)) throw new Error("AliExpress product id must be numeric");
    if (!/^[A-Z]{2}$/.test(options.countryCode)) throw new Error("Destination country code must be ISO alpha-2");
    return this.signedRequest("aliexpress.ds.freight.query", {
      product_id: options.productId,
      sku_id: options.skuId,
      quantity: options.quantity,
      country: options.countryCode,
      currency: options.currency,
    });
  }

  async createOrder(): Promise<never> {
    throw new Error(
      "Automatic AliExpress order creation is permanently disabled in the initial workflow. An administrator must manually purchase from the supplier after verified customer payment and approval.",
    );
  }

  async paySupplierOrder(): Promise<never> {
    throw new Error(
      "Automatic supplier payment is disabled. Supplier payment must be completed manually by the administrator through approved payment methods.",
    );
  }
}

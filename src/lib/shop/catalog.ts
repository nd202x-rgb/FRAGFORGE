import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { parseAliExpressProductUrl } from "../suppliers/aliexpress";
import {
  adminPricingDTO,
  adminProductDTO,
  adminSupplyDTO,
  assertNoPrivateFields,
  publicImageDTO,
  publicProductDTO,
  publicSpecificationDTO,
  publicVariantDTO,
} from "./dto";
import { calculateProductPrice, latestPublicPrice, selectSupplyForProduct } from "./pricing";
import { removeLocalProductImageFileIfUnreferenced } from "./media";
import { assertCustomerSafeText, structuralPublicUrlIssue } from "./privacy";
import type { AdminProductDTO, ProductStatus, PublicProductDTO } from "./types";

const urlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((value) => new URL(value).protocol === "https:", "HTTPS URL required");
const imageUrlSchema = z.string().min(1).max(2048).refine(
  (value) => structuralPublicUrlIssue(value) === null,
  "Image URL must be a safe HTTPS URL or a validated local /uploads/products path",
);

const manualProductSchema = z.object({
  title: z.string().min(3).max(240),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180).optional(),
  description: z.string().max(20_000).default(""),
  categorySlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  scale: z.string().max(80).optional(),
  manufacturer: z.string().max(160).optional(),
  brand: z.string().max(160).optional(),
  supplierName: z.string().min(2).max(160),
  supplierType: z.enum(["manual", "aliexpress", "other"]).default("manual"),
  supplierUrl: urlSchema.optional(),
  supplierProductUrl: urlSchema,
  supplierItemId: z.string().max(120).optional(),
  supplierCostMinor: z.number().int().min(0),
  supplierShippingMinor: z.number().int().min(0),
  otherCostMinor: z.number().int().min(0).default(0),
  costCurrency: z.string().regex(/^[A-Z]{3}$/),
  availabilityState: z.enum(["unknown", "available", "low_stock", "out_of_stock", "discontinued"]).default("unknown"),
  stockQuantity: z.number().int().min(0).nullable().optional(),
  shipsTo: z.array(z.string().regex(/^[A-Z]{2}$/)).default([]),
  deliveryMinDays: z.number().int().min(0).optional(),
  deliveryMaxDays: z.number().int().min(0).optional(),
  destinations: z
    .array(
      z.object({
        countryCode: z.string().regex(/^[A-Z]{2}$/),
        shippingCostMinor: z.number().int().min(0).nullable().optional(),
        currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
        deliveryMinDays: z.number().int().min(0).nullable().optional(),
        deliveryMaxDays: z.number().int().min(0).nullable().optional(),
        notes: z.string().max(1000).default(""),
      }),
    )
    .max(250)
    .default([]),
  verificationNotes: z.string().max(4000).min(1, "Verification notes are required"),
  authenticityStatus: z.enum(["unverified", "genuine_evidence", "licensed", "not_applicable", "rejected"]).default("unverified"),
  authenticityNotes: z.string().max(4000).default(""),
  images: z
    .array(
      z.object({
        url: imageUrlSchema,
        alt: z.string().max(240).default(""),
        sourceType: z.enum(["manual", "api", "supplier_provided", "licensed", "owned"]).default("manual"),
        sourceUrl: urlSchema.nullable().optional(),
        rightsStatus: z.enum(["unverified", "approved", "licensed", "supplier_provided", "owned", "rejected"]).default("unverified"),
      }),
    )
    .max(20)
    .default([]),
  variants: z
    .array(
      z.object({
        sku: z.string().min(1).max(120),
        name: z.string().min(1).max(160),
        supplierVariantId: z.string().max(160).optional(),
        attributes: z.record(z.string(), z.string()).default({}),
        stockStatus: z.enum(["unknown", "in_stock", "out_of_stock", "limited", "preorder"]).default("unknown"),
        // Optional exact variant economics. When either cost or shipping is
        // supplied both are required below; partial economics are never enough
        // for automatic profitable pricing.
        supplierCostMinor: z.number().int().min(0).optional(),
        supplierShippingMinor: z.number().int().min(0).optional(),
        otherCostMinor: z.number().int().min(0).optional(),
        availabilityState: z.enum(["unknown", "available", "low_stock", "out_of_stock", "discontinued"]).optional(),
        stockQuantity: z.number().int().min(0).nullable().optional(),
      }),
    )
    .max(100)
    .default([]),
  specifications: z
    .array(z.object({ name: z.string().min(1).max(120), value: z.string().min(1).max(1000) }))
    .max(100)
    .default([]),
});

export type ManualProductInput = z.input<typeof manualProductSchema>;

interface ProductRow {
  id: number;
  slug: string;
  title: string;
  description: string;
  category_id: number | null;
  status: ProductStatus;
  scale: string | null;
  manufacturer: string | null;
  brand: string | null;
  content_rights_status: string;
  authenticity_status?: string;
  authenticity_notes?: string;
  verification_notes: string;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  category_slug?: string | null;
  category_name?: string | null;
}

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160);
}

export function sanitizeSupplierDescription(value: string): string {
  return value
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 20_000);
}


function assertPublicCatalogInputIsSafe(parsed: z.output<typeof manualProductSchema>): void {
  assertCustomerSafeText(parsed.title, "product title");
  assertCustomerSafeText(sanitizeSupplierDescription(parsed.description), "product description");
  assertCustomerSafeText(parsed.scale, "product scale");
  assertCustomerSafeText(parsed.manufacturer, "product manufacturer");
  assertCustomerSafeText(parsed.brand, "product brand");
  for (const image of parsed.images) assertCustomerSafeText(image.alt, "image alt text");
  for (const variant of parsed.variants) {
    if ((variant.supplierCostMinor == null) !== (variant.supplierShippingMinor == null)) {
      throw new Error(`Variant ${variant.sku} must include both exact supplier cost and exact supplier shipping, or neither`);
    }
    const supplierVariantIdNormalized = variant.supplierVariantId?.trim().toLowerCase() ?? "";
    if (supplierVariantIdNormalized && variant.sku.trim().toLowerCase()=== supplierVariantIdNormalized) {
      throw new Error(`Variant ${variant.sku} uses the supplier variant identifier as its public SKU; use an independent FragForge SKU`);
    }
    assertCustomerSafeText(variant.sku, "variant SKU");
    assertCustomerSafeText(variant.name, "variant name");
    for (const [key, value] of Object.entries(variant.attributes)) {
      assertCustomerSafeText(key, "variant attribute name");
      assertCustomerSafeText(value, "variant attribute value");
    }
  }
  for (const specification of parsed.specifications) {
    assertCustomerSafeText(specification.name, "specification name");
    assertCustomerSafeText(specification.value, "specification value");
  }
}

function assertSupplierUrlIsParseable(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("Supplier product URL must use HTTPS");
}

function productImages(db: DatabaseSync, productId: number) {
  return (db
    .prepare(
      `SELECT id, url, alt, sort_order, is_primary FROM shop_product_images
       WHERE product_id = ? AND rights_status IN ('approved','licensed','supplier_provided','owned')
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(productId) as Array<Parameters<typeof publicImageDTO>[0]>).map(publicImageDTO);
}

function productSpecifications(db: DatabaseSync, productId: number) {
  return (db
    .prepare(
      `SELECT name, value, sort_order FROM shop_product_specifications
       WHERE product_id = ? AND is_public = 1 ORDER BY sort_order ASC, id ASC`,
    )
    .all(productId) as Array<Parameters<typeof publicSpecificationDTO>[0]>).map(publicSpecificationDTO);
}

type SupplyAvailabilityRow = {
  availability_state: string;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
};

function selectedSupplyAvailability(
  db: DatabaseSync,
  productId: number,
  variantId: number | null,
): SupplyAvailabilityRow | undefined {
  // Use the exact same fail-closed variant selection as checkout. If an exact
  // variant row exists but is unverified, generic parent facts must not make it
  // appear purchasable.
  const row = selectSupplyForProduct(db, productId, variantId);
  return row
    ? {
        availability_state: row.availability_state,
        delivery_min_days: row.delivery_min_days,
        delivery_max_days: row.delivery_max_days,
      }
    : undefined;
}

function availabilityFromSupply(row: SupplyAvailabilityRow | undefined): "available" | "unavailable" | "unknown" {
  if (!row) return "unknown";
  return row.availability_state === "available" || row.availability_state === "low_stock"
    ? "available"
    : row.availability_state === "out_of_stock" || row.availability_state === "discontinued"
      ? "unavailable"
      : "unknown";
}

function productVariants(db: DatabaseSync, productId: number) {
  const rows = db
    .prepare(
      `SELECT id, sku, name, attributes_json, stock_status FROM shop_product_variants
       WHERE product_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC`,
    )
    .all(productId) as Array<Omit<Parameters<typeof publicVariantDTO>[0], "stock_status"> & {
    stock_status: "unknown" | "in_stock" | "out_of_stock" | "limited" | "preorder";
  }>;
  return rows.map((row) => ({
    ...publicVariantDTO(row, latestPublicPrice(productId, row.id, db)),
    availability: availabilityFromSupply(selectedSupplyAvailability(db, productId, row.id)),
  }));
}

function publicAvailability(db: DatabaseSync, productId: number): {
  availability: "available" | "unavailable" | "unknown";
  deliveryEstimate: { minDays: number | null; maxDays: number | null } | null;
} {
  const variants = db
    .prepare("SELECT id FROM shop_product_variants WHERE product_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC")
    .all(productId) as Array<{ id: number }>;
  const selections = variants.length === 0
    ? [selectedSupplyAvailability(db, productId, null)]
    : variants.map((variant) => selectedSupplyAvailability(db, productId, variant.id));
  const states = selections.map((row) => availabilityFromSupply(row));
  const availableRows = selections.filter((row, index) => states[index] === "available");
  const availability = availableRows.length > 0
    ? "available"
    : states.length > 0 && states.every((state) => state === "unavailable")
      ? "unavailable"
      : states.some((state) => state === "unavailable")
        ? "unavailable"
        : "unknown";
  if (availableRows.length === 0) return { availability, deliveryEstimate: null };
  return {
    availability,
    deliveryEstimate: {
      minDays: availableRows.every((row) => row?.delivery_min_days !== null && row?.delivery_min_days !== undefined)
        ? Math.min(...availableRows.map((row) => row?.delivery_min_days as number))
        : null,
      maxDays: availableRows.every((row) => row?.delivery_max_days !== null && row?.delivery_max_days !== undefined)
        ? Math.max(...availableRows.map((row) => row?.delivery_max_days as number))
        : null,
    },
  };
}

function buildPublicProduct(db: DatabaseSync, row: ProductRow): PublicProductDTO {
  const availability = publicAvailability(db, row.id);
  const dto = publicProductDTO({
    product: row,
    images: productImages(db, row.id),
    variants: productVariants(db, row.id),
    specifications: productSpecifications(db, row.id),
    price: latestPublicPrice(row.id, null, db),
    availability: availability.availability,
    deliveryEstimate: availability.deliveryEstimate,
  });
  assertNoPrivateFields(dto, "payload", true);
  return dto;
}

interface PublishedProductQuery {
  query?: string;
  categorySlug?: string;
  scale?: string;
  manufacturer?: string;
  brand?: string;
  availability?: "available" | "unavailable" | "unknown";
  limit?: number;
  offset?: number;
  sort?: "newest" | "title" | "price_asc" | "price_desc";
  /** Server-page-only escape used after destination-localized display decoration. */
  unpaged?: boolean;
  db?: DatabaseSync;
}

function exactAvailabilityFilterSql(state: "available" | "unavailable" | "unknown"): string {
  // Catalog filtering must use exactly the same fail-closed exact-variant
  // supply precedence as pricing/cart/checkout. Once any exact supplier row
  // exists for a variant, generic parent rows are not a silent fallback: the
  // exact SKU facts are unknown until that exact row itself is verified.
  const exactRowsExist = `EXISTS (
    SELECT 1 FROM shop_product_supply exact_supply
    JOIN shop_suppliers exact_supplier
      ON exact_supplier.id = exact_supply.supplier_id AND exact_supplier.is_active = 1
    WHERE exact_supply.product_id = p.id
      AND exact_supply.variant_id = availability_variant.id
  )`;
  const exactVerifiedState = `(
    SELECT exact_state.availability_state
    FROM shop_product_supply exact_state
    JOIN shop_suppliers exact_state_supplier
      ON exact_state_supplier.id = exact_state.supplier_id AND exact_state_supplier.is_active = 1
    WHERE exact_state.product_id = p.id
      AND exact_state.variant_id = availability_variant.id
      AND exact_state.verified_at IS NOT NULL
    ORDER BY exact_state.id DESC LIMIT 1
  )`;
  const genericVerifiedState = `(
    SELECT generic_state.availability_state
    FROM shop_product_supply generic_state
    JOIN shop_suppliers generic_state_supplier
      ON generic_state_supplier.id = generic_state.supplier_id AND generic_state_supplier.is_active = 1
    WHERE generic_state.product_id = p.id
      AND generic_state.variant_id IS NULL
      AND generic_state.verified_at IS NOT NULL
    ORDER BY generic_state.id DESC LIMIT 1
  )`;
  const variantSelectedState = `(CASE WHEN ${exactRowsExist} THEN ${exactVerifiedState} ELSE ${genericVerifiedState} END)`;
  const baseSelectedState = `(
    SELECT supply_state.availability_state
    FROM shop_product_supply supply_state
    JOIN shop_suppliers supply_state_supplier
      ON supply_state_supplier.id = supply_state.supplier_id AND supply_state_supplier.is_active = 1
    WHERE supply_state.product_id = p.id
      AND supply_state.verified_at IS NOT NULL
      AND supply_state.variant_id IS NULL
    ORDER BY supply_state.id DESC LIMIT 1
  )`;
  const anyVariantIn = (states: string) => `EXISTS (
    SELECT 1 FROM shop_product_variants availability_variant
    WHERE availability_variant.product_id = p.id
      AND availability_variant.is_active = 1
      AND COALESCE(${variantSelectedState}, 'none') IN (${states})
  )`;
  const noActiveVariants = `NOT EXISTS (
    SELECT 1 FROM shop_product_variants no_availability_variant
    WHERE no_availability_variant.product_id = p.id AND no_availability_variant.is_active = 1
  )`;
  const baseIn = (states: string) => `(${noActiveVariants} AND COALESCE(${baseSelectedState}, 'none') IN (${states}))`;
  const availableSql = `(${anyVariantIn("'available','low_stock'")} OR ${baseIn("'available','low_stock'")})`;
  const unavailableSql = `(NOT ${availableSql} AND (${anyVariantIn("'out_of_stock','discontinued'")} OR ${baseIn("'out_of_stock','discontinued'")}))`;
  if (state === "available") return availableSql;
  if (state === "unavailable") return unavailableSql;
  return `(NOT ${availableSql} AND NOT ${unavailableSql})`;
}

function publishedProductWhere(options: PublishedProductQuery): {
  where: string;
  params: Array<string | number>;
} {
  const where = ["p.status = 'published'", "p.content_rights_status IN ('approved','licensed','supplier_provided')"];
  const params: Array<string | number> = [];
  if (options.categorySlug) {
    where.push("c.slug = ?");
    params.push(options.categorySlug);
  }
  if (options.query) {
    where.push("(p.title LIKE ? OR p.description LIKE ? OR p.manufacturer LIKE ? OR p.brand LIKE ?)");
    const q = `%${options.query.replaceAll("%", "").replaceAll("_", "")}%`;
    params.push(q, q, q, q);
  }
  if (options.scale) {
    where.push("p.scale = ?");
    params.push(options.scale);
  }
  if (options.manufacturer) {
    where.push("p.manufacturer = ?");
    params.push(options.manufacturer);
  }
  if (options.brand) {
    where.push("p.brand = ?");
    params.push(options.brand);
  }
  if (options.availability) {
    where.push(exactAvailabilityFilterSql(options.availability));
  }
  return { where: where.join(" AND "), params };
}

const PUBLIC_PRODUCT_SELECT = `
  SELECT p.id, p.slug, p.title, p.description, p.category_id, p.status, p.scale, p.manufacturer,
         p.brand, p.content_rights_status, p.authenticity_status, p.authenticity_notes,
         p.verification_notes, p.verified_at, p.created_at,
         p.updated_at, p.published_at, c.slug AS category_slug, c.name AS category_name
  FROM shop_products p
  LEFT JOIN shop_categories c ON c.id = p.category_id
`;

export function countPublishedProducts(options: PublishedProductQuery = {}): number {
  const db = options.db ?? getDb();
  const filter = publishedProductWhere(options);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM shop_products p
       LEFT JOIN shop_categories c ON c.id = p.category_id
       WHERE ${filter.where}`,
    )
    .get(...filter.params) as { count: number };
  return Number(row.count);
}

export function listPublishedProducts(options: PublishedProductQuery = {}): PublicProductDTO[] {
  const db = options.db ?? getDb();
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const filter = publishedProductWhere(options);
  // Price ordering is valid only within the single enforced active selling
  // currency. Restricting snapshots to that currency also prevents legacy mixed
  // rule experiments from comparing LKR and USD minor units numerically.
  const priceExpression = `(SELECT selling_price_minor FROM shop_price_calculation_snapshots s
    WHERE s.product_id = p.id AND s.snapshot_kind = 'canonical' AND s.destination_country_code IS NULL
      AND s.target_currency = (SELECT target_currency FROM shop_pricing_rules WHERE active = 1 ORDER BY id DESC LIMIT 1)
    ORDER BY s.id DESC LIMIT 1)`;
  const order =
    options.sort === "title"
      ? "p.title COLLATE NOCASE ASC"
      : options.sort === "price_asc"
        ? `COALESCE(${priceExpression}, 999999999) ASC, p.title COLLATE NOCASE ASC`
        : options.sort === "price_desc"
          ? `COALESCE(${priceExpression}, -1) DESC, p.title COLLATE NOCASE ASC`
          : "p.published_at DESC, p.id DESC";
  const rows = options.unpaged
    ? db
      .prepare(
        `${PUBLIC_PRODUCT_SELECT}
         WHERE ${filter.where}
         ORDER BY ${order}`,
      )
      .all(...filter.params) as unknown as ProductRow[]
    : db
      .prepare(
        `${PUBLIC_PRODUCT_SELECT}
         WHERE ${filter.where}
         ORDER BY ${order}
         LIMIT ? OFFSET ?`,
      )
      .all(...filter.params, limit, offset) as unknown as ProductRow[];
  return rows.map((row) => buildPublicProduct(db, row));
}

export function listPublicCatalogFacets(db: DatabaseSync = getDb()): {
  scales: string[];
  manufacturers: string[];
  brands: string[];
} {
  const values = (column: "scale" | "manufacturer" | "brand") =>
    (db
      .prepare(
        `SELECT DISTINCT ${column} AS value FROM shop_products
         WHERE status = 'published' AND ${column} IS NOT NULL AND trim(${column}) != ''
         ORDER BY ${column} COLLATE NOCASE ASC LIMIT 100`,
      )
      .all() as Array<{ value: string }>).map((row) => row.value);
  return { scales: values("scale"), manufacturers: values("manufacturer"), brands: values("brand") };
}

export function listRelatedProducts(product: PublicProductDTO, limit = 4, db: DatabaseSync = getDb()): PublicProductDTO[] {
  if (!product.category) return [];
  return listPublishedProducts({ categorySlug: product.category.slug, limit: limit + 1, sort: "newest", db })
    .filter((entry) => entry.id !== product.id)
    .slice(0, limit);
}

export function getPublishedProductById(
  productId: number,
  db: DatabaseSync = getDb(),
): PublicProductDTO | null {
  const row = db
    .prepare(
      `${PUBLIC_PRODUCT_SELECT}
       WHERE p.id = ? AND p.status = 'published'
         AND p.content_rights_status IN ('approved','licensed','supplier_provided')`,
    )
    .get(productId) as ProductRow | undefined;
  return row ? buildPublicProduct(db, row) : null;
}

export function getPublishedProductBySlug(
  slug: string,
  db: DatabaseSync = getDb(),
): PublicProductDTO | null {
  const row = db
    .prepare(
      `SELECT p.id, p.slug, p.title, p.description, p.category_id, p.status, p.scale, p.manufacturer,
              p.brand, p.content_rights_status, p.authenticity_status, p.authenticity_notes,
              p.verification_notes, p.verified_at, p.created_at,
              p.updated_at, p.published_at, c.slug AS category_slug, c.name AS category_name
       FROM shop_products p LEFT JOIN shop_categories c ON c.id = p.category_id
       WHERE p.slug = ? AND p.status = 'published'
         AND p.content_rights_status IN ('approved','licensed','supplier_provided')`,
    )
    .get(slug) as ProductRow | undefined;
  return row ? buildPublicProduct(db, row) : null;
}

/**
 * Creates a manually verified supplier/product draft and provenance import job.
 * The supplier URL is parsed locally only; this function never fetches or scrapes it.
 */
export function createManualProductDraft(
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): { productId: number; importJobId: number } {
  assertAdmin(actor);
  const parsed = manualProductSchema.parse(input);
  assertPublicCatalogInputIsSafe(parsed);
  assertSupplierUrlIsParseable(parsed.supplierProductUrl);
  if (parsed.supplierType === "aliexpress") {
    const aliExpressUrl = parseAliExpressProductUrl(parsed.supplierProductUrl);
    if (!aliExpressUrl.isAliExpressHost || !aliExpressUrl.productId) {
      throw new Error("Enter a valid individual HTTPS AliExpress product URL such as https://www.aliexpress.com/item/1234567890.html");
    }
    parsed.supplierProductUrl = aliExpressUrl.normalizedUrl;
    parsed.supplierItemId ??= aliExpressUrl.productId;
  }
  if (
    parsed.deliveryMinDays != null &&
    parsed.deliveryMaxDays != null &&
    parsed.deliveryMaxDays < parsed.deliveryMinDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  for (const destination of parsed.destinations) {
    if (destination.shippingCostMinor == null || !destination.currency) {
      throw new Error(`Verified destination shipping for ${destination.countryCode} requires an exact shipping cost and currency`);
    }
    if (
      destination.deliveryMinDays != null &&
      destination.deliveryMaxDays != null &&
      destination.deliveryMaxDays < destination.deliveryMinDays
    ) {
      throw new Error(`Maximum delivery days cannot be less than minimum delivery days for ${destination.countryCode}`);
    }
    if (destination.currency && destination.currency !== parsed.costCurrency) {
      throw new Error(`Destination shipping currency for ${destination.countryCode} must match the supplier cost currency`);
    }
  }
  const slug = parsed.slug ?? slugify(parsed.title);
  if (!slug) throw new Error("Product title does not produce a valid slug");

  db.exec("BEGIN IMMEDIATE");
  try {
    // Product import is not a category-management shortcut. Categories are a
    // constrained storefront taxonomy: choosing an existing row prevents typo
    // duplicates and, critically, never silently renames a canonical category.
    const category = db
      .prepare("SELECT id, name FROM shop_categories WHERE slug = ? AND is_active = 1")
      .get(parsed.categorySlug) as { id: number; name: string } | undefined;
    if (!category) {
      throw new Error("Choose an existing active catalog category; product import does not create or rename categories");
    }

    const productResult = db
      .prepare(
        `INSERT INTO shop_products (
          slug, title, description, category_id, status, scale, manufacturer, brand,
          content_rights_status, authenticity_status, authenticity_notes, verification_notes, verified_at, created_by, updated_by
        ) VALUES (?, ?, ?, ?, 'pending_approval', ?, ?, ?, 'unverified', ?, ?, ?, datetime('now'), ?, ?)`,
      )
      .run(
        slug,
        parsed.title,
        sanitizeSupplierDescription(parsed.description),
        category.id,
        parsed.scale ?? null,
        parsed.manufacturer ?? null,
        parsed.brand ?? null,
        parsed.authenticityStatus,
        parsed.authenticityNotes,
        parsed.verificationNotes,
        actor.id,
        actor.id,
      );
    const productId = Number(productResult.lastInsertRowid);

    const existingSupplier = db
      .prepare(
        `SELECT id FROM shop_suppliers
         WHERE supplier_type = ? AND ((url IS NOT NULL AND url = ?) OR lower(name) = lower(?))
         ORDER BY CASE WHEN url = ? THEN 0 ELSE 1 END, id ASC LIMIT 1`,
      )
      .get(parsed.supplierType, parsed.supplierUrl ?? "", parsed.supplierName, parsed.supplierUrl ?? "") as
      | { id: number }
      | undefined;
    let supplierId: number;
    if (existingSupplier) {
      db.prepare(
        "UPDATE shop_suppliers SET name = ?, url = COALESCE(?, url), updated_at = datetime('now') WHERE id = ?",
      ).run(parsed.supplierName, parsed.supplierUrl ?? null, existingSupplier.id);
      supplierId = existingSupplier.id;
    } else {
      const supplierResult = db
        .prepare(
          `INSERT INTO shop_suppliers (name, supplier_type, url, notes, created_by)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(parsed.supplierName, parsed.supplierType, parsed.supplierUrl ?? null, "Manual verified import", actor.id);
      supplierId = Number(supplierResult.lastInsertRowid);
    }

    const insertVariant = db.prepare(
      `INSERT INTO shop_product_variants (product_id, sku, supplier_variant_id, name, attributes_json, stock_status, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertedVariants: Array<{ input: (typeof parsed.variants)[number]; id: number }> = [];
    parsed.variants.forEach((variant, index) => {
      const inserted = insertVariant.run(
        productId,
        variant.sku,
        variant.supplierVariantId ?? null,
        variant.name,
        JSON.stringify(variant.attributes),
        variant.stockStatus,
        index,
      );
      insertedVariants.push({ input: variant, id: Number(inserted.lastInsertRowid) });
    });

    const supplyResult = db.prepare(
      `INSERT INTO shop_product_supply (
        product_id, variant_id, supplier_id, supplier_product_url, supplier_item_id,
        supplier_variant_id, cost_minor, shipping_cost_minor, other_cost_minor, cost_currency,
        availability_state, stock_quantity, ships_to_json, delivery_min_days, delivery_max_days, verified_at,
        verification_notes, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, datetime('now'))`,
    ).run(
      productId,
      null,
      supplierId,
      parsed.supplierProductUrl,
      parsed.supplierItemId ?? null,
      null,
      parsed.supplierCostMinor,
      parsed.supplierShippingMinor,
      parsed.otherCostMinor,
      parsed.costCurrency,
      parsed.availabilityState,
      parsed.stockQuantity ?? null,
      JSON.stringify([...new Set([...parsed.shipsTo, ...parsed.destinations.map((entry) => entry.countryCode)])]),
      parsed.deliveryMinDays ?? null,
      parsed.deliveryMaxDays ?? null,
      parsed.verificationNotes,
    );
    const supplyId = Number(supplyResult.lastInsertRowid);
    const insertDestination = db.prepare(
      `INSERT INTO shop_product_supply_destinations (
        supply_id, country_code, shipping_cost_minor, currency, delivery_min_days, delivery_max_days,
        verified_at, notes, fact_source
      ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)`,
    );
    const fallbackDestinations = parsed.shipsTo.map((countryCode) => ({
      countryCode,
      shippingCostMinor: parsed.supplierShippingMinor,
      currency: parsed.costCurrency,
      deliveryMinDays: parsed.deliveryMinDays ?? null,
      deliveryMaxDays: parsed.deliveryMaxDays ?? null,
      notes: parsed.verificationNotes,
      factSource: "inherited" as const,
    }));
    const mergedDestinations = new Map<
      string,
      {
        countryCode: string;
        shippingCostMinor: number | null;
        currency: string;
        deliveryMinDays: number | null;
        deliveryMaxDays: number | null;
        notes: string;
        factSource: "inherited" | "custom";
      }
    >();
    for (const destination of [...fallbackDestinations, ...parsed.destinations]) {
      mergedDestinations.set(destination.countryCode, {
        countryCode: destination.countryCode,
        shippingCostMinor: destination.shippingCostMinor ?? null,
        currency: destination.currency ?? parsed.costCurrency,
        deliveryMinDays: destination.deliveryMinDays ?? null,
        deliveryMaxDays: destination.deliveryMaxDays ?? null,
        notes: destination.notes || parsed.verificationNotes,
        factSource: parsed.destinations.some((entry) => entry.countryCode === destination.countryCode) ? "custom" as const : "inherited" as const,
      });
    }
    for (const destination of mergedDestinations.values()) {
      insertDestination.run(
        supplyId,
        destination.countryCode,
        destination.shippingCostMinor,
        destination.currency,
        destination.deliveryMinDays,
        destination.deliveryMaxDays,
        destination.notes,
        destination.factSource,
      );
    }

    // Exact SKU economics are separate supply rows. They intentionally start
    // with no per-country destination rows: country delivery for that variant
    // must be verified/administered explicitly rather than copied from another
    // SKU. Canonical pricing can use the exact cost facts immediately, while
    // destination checkout fails closed until exact destination evidence exists.
    const insertVariantSupply = db.prepare(
      `INSERT INTO shop_product_supply (
        product_id, variant_id, supplier_id, supplier_product_url, supplier_item_id,
        supplier_variant_id, cost_minor, shipping_cost_minor, other_cost_minor, cost_currency,
        availability_state, stock_quantity, ships_to_json, delivery_min_days, delivery_max_days,
        verified_at, verification_notes, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, datetime('now'), ?, datetime('now'))`,
    );
    for (const variant of insertedVariants) {
      if (variant.input.supplierCostMinor == null || variant.input.supplierShippingMinor == null) continue;
      insertVariantSupply.run(
        productId,
        variant.id,
        supplierId,
        parsed.supplierProductUrl,
        parsed.supplierItemId ?? null,
        variant.input.supplierVariantId ?? null,
        variant.input.supplierCostMinor,
        variant.input.supplierShippingMinor,
        variant.input.otherCostMinor ?? parsed.otherCostMinor,
        parsed.costCurrency,
        variant.input.availabilityState ?? parsed.availabilityState,
        variant.input.stockQuantity ?? null,
        parsed.deliveryMinDays ?? null,
        parsed.deliveryMaxDays ?? null,
        parsed.verificationNotes,
      );
    }

    const insertImage = db.prepare(
      `INSERT INTO shop_product_images (product_id, url, alt, sort_order, is_primary, source_type, source_url, rights_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    parsed.images.forEach((image, index) => {
      insertImage.run(
        productId,
        image.url,
        image.alt,
        index,
        index === 0 ? 1 : 0,
        image.sourceType,
        image.sourceUrl ?? null,
        image.rightsStatus,
      );
    });

    const insertSpecification = db.prepare(
      `INSERT INTO shop_product_specifications (product_id, name, value, sort_order, is_public)
       VALUES (?, ?, ?, ?, 1)`,
    );
    parsed.specifications.forEach((specification, index) => {
      insertSpecification.run(productId, specification.name, specification.value, index);
    });

    db.prepare(
      `INSERT INTO shop_product_approval_events (product_id, action, to_status, actor_user_id, note)
       VALUES (?, 'submitted', 'pending_approval', ?, ?)`,
    ).run(productId, actor.id, "Manual verified supplier data submitted");

    const importResult = db
      .prepare(
        `INSERT INTO shop_import_jobs (
          import_type, status, supplier_url, input_json, normalized_json, created_by,
          verified_by, verified_at, product_id
        ) VALUES ('manual', 'normalized', ?, ?, ?, ?, ?, datetime('now'), ?)`,
      )
      .run(
        parsed.supplierProductUrl,
        JSON.stringify({ ...parsed, supplierProductUrl: parsed.supplierProductUrl }),
        JSON.stringify({ productId, title: parsed.title, verifiedManually: true }),
        actor.id,
        actor.id,
        productId,
      );

    db.exec("COMMIT");
    return { productId, importJobId: Number(importResult.lastInsertRowid) };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function transitionProductStatus(options: {
  productId: number;
  action:
    | "approved"
    | "rejected"
    | "published"
    | "unpublished"
    | "rights_verified"
    | "rights_rejected"
    | "authenticity_verified"
    | "authenticity_rejected";
  note?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  assertAdmin(options.actor);
  const product = db
    .prepare("SELECT id, status, content_rights_status FROM shop_products WHERE id = ?")
    .get(options.productId) as
    | { id: number; status: ProductStatus; content_rights_status: string }
    | undefined;
  if (!product) throw new Error("Product not found");

  db.exec("BEGIN IMMEDIATE");
  try {
    if (options.action === "rights_verified") {
      db.prepare(
        "UPDATE shop_products SET content_rights_status = 'approved', updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
      db.prepare(
        "UPDATE shop_product_images SET rights_status = 'approved' WHERE product_id = ? AND rights_status != 'rejected'",
      ).run(options.productId);
    } else if (options.action === "rights_rejected") {
      db.prepare(
        "UPDATE shop_products SET content_rights_status = 'rejected', status = 'rejected', updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else if (options.action === "authenticity_verified") {
      db.prepare(
        "UPDATE shop_products SET authenticity_status = CASE WHEN authenticity_status = 'unverified' THEN 'genuine_evidence' ELSE authenticity_status END, updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else if (options.action === "authenticity_rejected") {
      db.prepare(
        "UPDATE shop_products SET authenticity_status = 'rejected', status = 'rejected', updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else if (options.action === "approved") {
      db.prepare(
        "UPDATE shop_products SET status = 'approved', verified_at = datetime('now'), updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else if (options.action === "rejected") {
      db.prepare(
        "UPDATE shop_products SET status = 'rejected', updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else if (options.action === "published") {
      const current = db
        .prepare("SELECT status, content_rights_status, authenticity_status FROM shop_products WHERE id = ?")
        .get(options.productId) as { status: ProductStatus; content_rights_status: string; authenticity_status: string };
      if (current.status !== "approved" && current.status !== "unpublished") {
        throw new Error("Only approved products can be published");
      }
      if (current.status === "unpublished") {
        // `unpublished` is not itself approval evidence. Because older code
        // allowed products to enter that state before approval, republication
        // must be backed by an actual recorded approval decision.
        const approval = db
          .prepare(
            `SELECT id FROM shop_product_approval_events
             WHERE product_id = ? AND action = 'approved' ORDER BY id DESC LIMIT 1`,
          )
          .get(options.productId);
        if (!approval) throw new Error("A recorded product approval decision is required before publication");
      }
      if (!["approved", "licensed", "supplier_provided"].includes(current.content_rights_status)) {
        throw new Error("Product content/image rights must be verified before publication");
      }
      if (!["genuine_evidence", "licensed", "not_applicable"].includes(current.authenticity_status)) {
        throw new Error("Authenticity/IP/licensing evidence must be verified before publication");
      }
      const imageRights = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN rights_status IN ('approved','licensed','supplier_provided','owned') THEN 1 ELSE 0 END) AS verified,
                  SUM(CASE WHEN rights_status IN ('unverified','rejected') THEN 1 ELSE 0 END) AS bad
           FROM shop_product_images WHERE product_id = ?`,
        )
        .get(options.productId) as { total: number; verified: number | null; bad: number | null };
      if (Number(imageRights.total) === 0 || Number(imageRights.verified ?? 0) === 0) {
        throw new Error("At least one rights-verified product image is required before publication");
      }
      if (Number(imageRights.bad ?? 0) > 0) throw new Error("Every product image must have verified rights before publication");
      const publicBoundaryRow = db
        .prepare(`${PUBLIC_PRODUCT_SELECT} WHERE p.id = ?`)
        .get(options.productId) as ProductRow | undefined;
      if (publicBoundaryRow) {
        // Fail closed before unsafe pasted copy can become public. The DTO
        // guard scans string values as well as object keys.
        buildPublicProduct(db, publicBoundaryRow);
      }
      calculateProductPrice({ productId: options.productId, actorUserId: options.actor.id, db });
      db.prepare(
        "UPDATE shop_products SET status = 'published', published_at = datetime('now'), updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    } else {
      if (product.status !== "published") {
        throw new Error("Only published products can be unpublished");
      }
      db.prepare(
        "UPDATE shop_products SET status = 'unpublished', updated_by = ?, updated_at = datetime('now') WHERE id = ?",
      ).run(options.actor.id, options.productId);
    }

    db.prepare(
      `INSERT INTO shop_product_approval_events (product_id, action, from_status, to_status, actor_user_id, note)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      options.productId,
      options.action,
      product.status,
      options.action === "published" ? "published" : options.action === "unpublished" ? "unpublished" : null,
      options.actor.id,
      options.note ?? "",
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Permanently delete a product and its catalog-only dependent records. Public
 * order item snapshots are immutable historical customer data, so their product
 * foreign keys are detached rather than deleting or altering past orders.
 */
export function deleteProduct(
  productId: number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const product = db
    .prepare("SELECT id, slug, title, status FROM shop_products WHERE id = ?")
    .get(productId) as { id: number; slug: string; title: string; status: string } | undefined;
  if (!product) throw new Error("Product not found");

  const localImageUrls = (db
    .prepare("SELECT url FROM shop_product_images WHERE product_id = ?")
    .all(productId) as Array<{ url: string }>).map((row) => row.url);

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE shop_import_jobs SET product_id = NULL WHERE product_id = ?").run(productId);
    db.prepare("UPDATE shop_order_items SET product_id = NULL WHERE product_id = ?").run(productId);
    for (const table of [
      "shop_cart_items",
      "shop_wishlist_items",
      "shop_recently_viewed",
      "shop_compare_items",
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE product_id = ?`).run(productId);
    }
    db.prepare(
      `DELETE FROM shop_product_supply_destinations
       WHERE supply_id IN (SELECT id FROM shop_product_supply WHERE product_id = ?)`,
    ).run(productId);
    for (const table of [
      "shop_product_supply",
      "shop_price_calculation_snapshots",
      "shop_pricing_rules",
      "shop_product_specifications",
      "shop_product_images",
      "shop_product_variants",
      "shop_product_approval_events",
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE product_id = ?`).run(productId);
    }
    const result = db.prepare("DELETE FROM shop_products WHERE id = ?").run(productId);
    if (Number(result.changes) === 0) throw new Error("Product not found");
    db.prepare(
      `INSERT INTO shop_admin_audit_log (actor_user_id, action, entity_type, entity_id, details_json)
       VALUES (?, 'product_delete', 'shop_product', ?, ?)`,
    ).run(actor.id, String(productId), JSON.stringify({ slug: product.slug, title: product.title, status: product.status }));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  for (const url of localImageUrls) {
    removeLocalProductImageFileIfUnreferenced({ url, db });
  }
}

/** PRIVATE admin read. Caller must pass an authenticated admin actor. */
export function getAdminProduct(
  productId: number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminProductDTO | null {
  assertAdmin(actor);
  const row = db
    .prepare(
      `SELECT p.id, p.slug, p.title, p.description, p.category_id, p.status, p.scale, p.manufacturer,
              p.brand, p.content_rights_status, p.authenticity_status, p.authenticity_notes,
              p.verification_notes, p.verified_at, p.created_at,
              p.updated_at, p.published_at, c.slug AS category_slug, c.name AS category_name
       FROM shop_products p LEFT JOIN shop_categories c ON c.id = p.category_id
       WHERE p.id = ?`,
    )
    .get(productId) as ProductRow | undefined;
  if (!row) return null;

  const supplyRows = db
    .prepare(
      `SELECT s.id, s.supplier_id, sup.name AS supplier_name, s.supplier_product_url, s.supplier_item_id,
              s.cost_minor, s.shipping_cost_minor, s.other_cost_minor, s.cost_currency,
              s.availability_state, s.stock_quantity, s.ships_to_json, s.delivery_min_days,
              s.delivery_max_days, s.verified_at, s.verification_notes, s.last_checked_at
       FROM shop_product_supply s JOIN shop_suppliers sup ON sup.id = s.supplier_id
       WHERE s.product_id = ? ORDER BY s.id ASC`,
    )
    .all(productId) as Array<Parameters<typeof adminSupplyDTO>[0]>;
  const pricingRow = db
    .prepare(
      `SELECT total_cost_minor, selling_price_minor, profit_minor, margin_bp, target_currency,
              pricing_rule_id, created_at
       FROM shop_price_calculation_snapshots WHERE product_id = ? AND snapshot_kind = 'canonical' AND destination_country_code IS NULL ORDER BY id DESC LIMIT 1`,
    )
    .get(productId) as Parameters<typeof adminPricingDTO>[0] | undefined;

  // buildPublicProduct only copies whitelisted public fields even when status is not published.
  const publicPart = buildPublicProduct(db, row);
  return adminProductDTO(publicPart, {
    status: row.status,
    contentRightsStatus: row.content_rights_status,
    authenticityStatus: row.authenticity_status ?? "unverified",
    authenticityNotes: row.authenticity_notes ?? "",
    verificationNotes: row.verification_notes,
    verifiedAt: row.verified_at,
    supply: supplyRows.map(adminSupplyDTO),
    pricing: pricingRow ? adminPricingDTO(pricingRow) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

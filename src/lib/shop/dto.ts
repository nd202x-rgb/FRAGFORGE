import "server-only";

import type {
  AdminPricingDTO,
  AdminProductDTO,
  AdminSupplyDTO,
  PublicMoneyDTO,
  PublicProductDTO,
  PublicProductImageDTO,
  PublicProductSpecificationDTO,
  PublicProductVariantDTO,
} from "./types";
import { customerTextIssue, structuralPublicUrlIssue } from "./privacy";

const FORBIDDEN_PUBLIC_KEYS = new Set([
  "cost",
  "costMinor",
  "supplierCost",
  "supplierCostMinor",
  "supplierShipping",
  "supplierShippingMinor",
  "otherCost",
  "otherCostMinor",
  "profit",
  "profitMinor",
  "estimatedProfit",
  "margin",
  "marginBp",
  "estimatedMarginBp",
  "supplierProductUrl",
  "supplierUrl",
  "rawPayload",
  "rawPayloadJson",
  "supplier_cost_minor",
  "supplier_shipping_minor",
  "shipping_cost_minor",
  "other_cost_minor",
  "profit_minor",
  "margin_bp",
  "supplier_product_url",
  "supplier_url",
  "raw_payload_json",
]);

function money(amountMinor: number, currency: string): PublicMoneyDTO {
  return { amountMinor, currency };
}

export function publicImageDTO(row: {
  id: number;
  url: string;
  alt: string;
  sort_order: number;
  is_primary: number;
}): PublicProductImageDTO {
  return {
    id: row.id,
    url: row.url,
    alt: row.alt,
    sortOrder: row.sort_order,
    isPrimary: row.is_primary === 1,
  };
}

export function publicSpecificationDTO(row: {
  name: string;
  value: string;
  sort_order: number;
}): PublicProductSpecificationDTO {
  return { name: row.name, value: row.value, sortOrder: row.sort_order };
}

export function publicVariantDTO(
  row: {
    id: number;
    sku: string;
    name: string;
    attributes_json: string;
    stock_status: PublicProductVariantDTO["stockStatus"];
  },
  price: PublicMoneyDTO | null,
): PublicProductVariantDTO {
  let attributes: Record<string, string> = {};
  try {
    const parsed = JSON.parse(row.attributes_json) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      attributes = Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
      );
    }
  } catch {
    attributes = {};
  }
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    attributes,
    stockStatus: row.stock_status,
    availability: "unknown",
    price,
  };
}

/** Explicit whitelist: only customer-safe catalog fields are copied. */
export function publicProductDTO(parts: {
  product: {
    id: number;
    slug: string;
    title: string;
    description: string;
    scale: string | null;
    manufacturer: string | null;
    brand: string | null;
    published_at: string | null;
    category_id?: number | null;
    category_slug?: string | null;
    category_name?: string | null;
  };
  images: PublicProductImageDTO[];
  variants: PublicProductVariantDTO[];
  specifications: PublicProductSpecificationDTO[];
  price: PublicMoneyDTO | null;
  availability: PublicProductDTO["availability"];
  deliveryEstimate: PublicProductDTO["deliveryEstimate"];
}): PublicProductDTO {
  const product = parts.product;
  const dto: PublicProductDTO = {
    id: product.id,
    slug: product.slug,
    title: product.title,
    description: product.description,
    category:
      product.category_id && product.category_slug && product.category_name
        ? { id: product.category_id, slug: product.category_slug, name: product.category_name }
        : null,
    scale: product.scale,
    manufacturer: product.manufacturer,
    brand: product.brand,
    price: parts.price,
    availability: parts.availability,
    deliveryEstimate: parts.deliveryEstimate,
    images: parts.images,
    variants: parts.variants,
    specifications: parts.specifications,
    publishedAt: product.published_at,
  };
  assertNoPrivateFields(dto);
  return dto;
}

/** PRIVATE serializer. Call only after requireAdmin authorization. */
export function adminSupplyDTO(row: {
  id: number;
  supplier_id: number;
  supplier_name: string;
  supplier_product_url: string;
  supplier_item_id: string | null;
  cost_minor: number;
  shipping_cost_minor: number;
  other_cost_minor: number;
  cost_currency: string;
  availability_state: string;
  stock_quantity: number | null;
  ships_to_json: string;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
  verified_at: string | null;
  verification_notes: string;
  last_checked_at: string | null;
}): AdminSupplyDTO {
  let shipsTo: string[] = [];
  try {
    const parsed = JSON.parse(row.ships_to_json) as unknown;
    if (Array.isArray(parsed)) shipsTo = parsed.map(String);
  } catch {
    shipsTo = [];
  }
  return {
    id: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    supplierProductUrl: row.supplier_product_url,
    supplierItemId: row.supplier_item_id,
    cost: money(row.cost_minor, row.cost_currency),
    supplierShipping: money(row.shipping_cost_minor, row.cost_currency),
    otherCost: money(row.other_cost_minor, row.cost_currency),
    availabilityState: row.availability_state,
    stockQuantity: row.stock_quantity,
    shipsTo,
    deliveryMinDays: row.delivery_min_days,
    deliveryMaxDays: row.delivery_max_days,
    verifiedAt: row.verified_at,
    verificationNotes: row.verification_notes,
    lastCheckedAt: row.last_checked_at,
  };
}

/** PRIVATE serializer. Call only after requireAdmin authorization. */
export function adminPricingDTO(row: {
  total_cost_minor: number;
  selling_price_minor: number;
  profit_minor: number;
  margin_bp: number;
  target_currency: string;
  pricing_rule_id: number | null;
  created_at: string;
}): AdminPricingDTO {
  return {
    totalCost: money(row.total_cost_minor, row.target_currency),
    sellingPrice: money(row.selling_price_minor, row.target_currency),
    estimatedProfit: money(row.profit_minor, row.target_currency),
    estimatedMarginBp: row.margin_bp,
    ruleId: row.pricing_rule_id,
    calculatedAt: row.created_at,
  };
}

/** PRIVATE serializer. Call only after requireAdmin authorization. */
export function adminProductDTO(
  publicDto: PublicProductDTO,
  privateParts: {
    status: AdminProductDTO["status"];
    contentRightsStatus: string;
    authenticityStatus: string;
    authenticityNotes: string;
    verificationNotes: string;
    verifiedAt: string | null;
    supply: AdminSupplyDTO[];
    pricing: AdminPricingDTO | null;
    createdAt: string;
    updatedAt: string;
  },
): AdminProductDTO {
  return { ...publicDto, ...privateParts };
}

/**
 * Defense-in-depth regression guard for payloads leaving the public boundary.
 * It catches accidental future additions of private economics/url field names.
 */
export function assertNoPrivateFields(value: unknown, path = "payload", scanFreeText = false): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoPrivateFields(entry, `${path}[${index}]`, scanFreeText));
    return;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.replaceAll("_", "").toLowerCase();
    if (
      FORBIDDEN_PUBLIC_KEYS.has(key) ||
      normalized.includes("supplier") ||
      normalized.includes("profit") ||
      normalized.includes("margin") ||
      normalized === "cost" ||
      normalized.endsWith("costminor") ||
      normalized.includes("rawpayload")
    ) {
      throw new Error(`Private commerce field '${key}' must not appear in public payload at ${path}`);
    }

    // Free text is part of the public boundary too. A malicious or mistaken
    // admin paste must fail closed even when it is stored in an otherwise
    // whitelisted description/specification/variant field. Structural URL
    // fields (product images, future hosted-checkout URLs) are exempt here
    // because they are not free text; private supplier URL field names are
    // already rejected above and never reach this exemption.
    // Free-text scanning is opt-in for commerce-owned catalog copy. Community
    // posts and encyclopedia discussion must be able to use ordinary words such
    // as cost/profit and legitimate links; they are governed by moderation
    // policy rather than the supplier-economics catalog validator.
    if (scanFreeText && typeof entry === "string") {
      if (normalized.includes("url")) {
        // URLs are not exempt from scanning merely because their key is `url`.
        // Parse and scan the serialized URL/query for credentials, fragments,
        // supplier-marketplace identifiers and private economics terminology.
        const urlIssue = structuralPublicUrlIssue(entry);
        if (urlIssue) {
          throw new Error(`Unsafe public commerce URL in '${key}' at ${path}: ${urlIssue}`);
        }
      } else {
        const valueIssue = customerTextIssue(entry);
        if (valueIssue) {
          throw new Error(`Unsafe public commerce text in '${key}' at ${path}: ${valueIssue}`);
        }
      }
    }
    assertNoPrivateFields(entry, `${path}.${key}`, scanFreeText);
  }
}

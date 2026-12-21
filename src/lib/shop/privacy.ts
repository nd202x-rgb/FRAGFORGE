import "server-only";

const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"']+/i;
const SUPPLIER_MARKETPLACE_PATTERN = /(?:aliexpress|alibaba|alicdn|taobao|1688|dropship|wholesale)/i;
const INTERNAL_ECONOMICS_PATTERN = /\b(?:costs?|profits?|margins?|purchase price|buying price|supplier price|supplier cost|supplier shipping|supplier url)\b/i;
const PRIVATE_URL_COMPACT_PATTERN = /(?:suppliercost|suppliershipping|supplierurl|supplierproduct|costminor|shippingcostminor|profitminor|marginbp|rawpayload)/i;

/**
 * Returns why free text is unsafe for customer-facing catalog/status content.
 * Public merchandising copy never needs embedded URLs, supplier-marketplace
 * references, or economics terminology. Structural image/checkout URL fields are
 * handled separately and intentionally do not use this free-text validator.
 */
export function customerTextIssue(value: string | null | undefined): string | null {
  if (!value) return null;
  if (URL_PATTERN.test(value)) return "must not contain URLs";
  if (SUPPLIER_MARKETPLACE_PATTERN.test(value)) return "must not contain supplier marketplace references";
  if (INTERNAL_ECONOMICS_PATTERN.test(value)) return "must not contain internal pricing or supplier economics terminology";
  return null;
}


/**
 * Structural URL validation for public image/checkout fields. Unlike free-text
 * validation this permits a URL, but parses the complete serialized form and
 * rejects credentials, fragments, supplier-marketplace references and any
 * internal economics/supplier-identifying data in the path or query. Query keys
 * and values are decoded before scanning so `supplierCostMinor` or similar data
 * cannot be smuggled through an otherwise whitelisted `url` field.
 */
export function structuralPublicUrlIssue(value: string | null | undefined): string | null {
  if (!value) return "URL is required";
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return "must not contain whitespace or control characters";
  if (value.startsWith("/uploads/products/")) {
    return /^\/uploads\/products\/[a-z0-9-]+\.(jpg|png|webp)$/i.test(value)
      ? null
      : "must be a validated local product-upload filename";
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "must be an absolute HTTPS URL or validated local upload path";
  }
  if (parsed.protocol !== "https:") return "must use HTTPS";
  if (parsed.username || parsed.password) return "must not contain userinfo credentials";
  const serialized = parsed.toString();
  const decodedParts = [serialized];
  for (const [key, paramValue] of parsed.searchParams.entries()) {
    decodedParts.push(key, paramValue);
  }
  const haystack = decodedParts.join("\n");
  if (SUPPLIER_MARKETPLACE_PATTERN.test(haystack)) return "must not contain supplier marketplace references";
  if (INTERNAL_ECONOMICS_PATTERN.test(haystack) || PRIVATE_URL_COMPACT_PATTERN.test(haystack)) return "must not contain internal pricing or supplier economics data";
  return null;
}

export function assertStructuralPublicUrl(value: string | null | undefined, label: string): void {
  const issue = structuralPublicUrlIssue(value);
  if (issue) throw new Error(`${label} ${issue}`);
}

/**
 * Defense-in-depth check for free-text that will be serialized to customers.
 * Supplier identity/URLs and all economics stay in admin-only fields.
 */
export function assertCustomerSafeText(value: string | null | undefined, label: string): void {
  const issue = customerTextIssue(value);
  if (issue) throw new Error(`${label} ${issue}`);
}

/** Backwards-compatible name used by order/status workflows. */
export function assertCustomerSafeNote(value: string | null | undefined, label: string): void {
  assertCustomerSafeText(value, label);
}

/** Detects exact configured supplier names pasted into customer-facing operational text. */
export function assertNoConfiguredSupplierName(
  value: string | null | undefined,
  label: string,
  supplierNames: string[],
): void {
  if (!value) return;
  const haystack = value.toLowerCase();
  for (const supplierName of supplierNames) {
    const normalized = supplierName.trim().toLowerCase();
    if (normalized.length >= 3 && haystack.includes(normalized)) {
      throw new Error(`${label} must not contain a configured supplier name`);
    }
  }
}

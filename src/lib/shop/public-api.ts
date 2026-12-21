import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { assertNoPrivateFields } from "./dto";
import { HttpBodyError } from "../http-body";

/** Serialize only whitelisted public payloads and scan them before they leave the server. */
export function publicJson(data: unknown, init?: ResponseInit): NextResponse {
  assertNoPrivateFields(data, "payload", true);
  const headers = new Headers(init?.headers);
  // Even non-private public shop responses can be cookie-personalized through
  // destination/currency/cart state. Never allow downstream caches to persist
  // one visitor's response for another visitor.
  headers.set("Cache-Control", "no-store, private");
  headers.set("Vary", "Cookie");
  return NextResponse.json({ data }, { ...init, headers });
}

interface ExpectedPublicError {
  status: number;
  message: string;
}

/**
 * Explicit allowlist of domain validation/conflict messages. Plain unexpected
 * Error.message text is never echoed: JavaScript/SQLite/filesystem strings can
 * contain implementation detail, and even their capitalization often matches
 * broad words such as "cannot".
 */
function expectedPublicError(raw: string): ExpectedPublicError | null {
  // Match stock exhaustion before the broader supplier/privacy guard. The
  // public correction may mention verified stock, but never supplier identity,
  // cost, margin or sourcing detail.
  const insufficientStock = /^Insufficient verified supplier stock for (.{1,160})$/.exec(raw);
  if (insufficientStock) {
    return {
      status: 409,
      message: `Insufficient verified stock is currently available for ${insufficientStock[1]}. Reduce the quantity or remove the item before checkout.`,
    };
  }
  if (raw === "Product availability is not currently verified" || raw === "Selected variant availability is not currently verified") {
    return { status: 409, message: raw };
  }
  if (/supplier|cost|profit|margin|fx rate|not been verified|availability has not been verified/i.test(raw)) {
    return { status: 409, message: "Product pricing or delivery is not currently publicly available" };
  }
  if (raw === "Product is not publicly available" || raw === "Order not found") {
    return { status: 404, message: raw };
  }
  if (raw.startsWith("Checkout totals changed after review")) {
    return { status: 409, message: raw };
  }
  if (raw === "APP_BASE_URL is required before hosted payment checkout can be created") {
    return { status: 503, message: "Hosted payment checkout is not configured" };
  }
  const safeBadRequestPatterns = [
    /^Cannot merge carts owned by different accounts$/,
    /^Product variant is required$/,
    /^Product variant is not available$/,
    /^Product variant is unavailable$/,
    /^Product variant is out of stock$/,
    /^Product pricing is not currently publicly available$/,
    /^Quantity must be between 1 and 99$/,
    /^Invalid quantity$/,
    /^Cart not found$/,
    /^Cart is empty$/,
    /^Cart is not owned by this customer or is no longer active$/,
    /^Shipping to [A-Z]{2} is not currently supported$/,
    /^No active shipping rate exists for [A-Z]{2}$/,
    /^Mixed-currency carts are not supported in the initial checkout$/,
    /^Unable to determine order currency$/,
    /^Order is not payable in its current state$/,
    /^A hosted checkout is already being created for this order; retry shortly instead of creating another session$/,
    /^Order already has a reconciled payment attempt$/,
    /^.{1,160} requires a variant selection$/,
    /^.{1,160} is not currently available$/,
    /^Unsupported country selection$/,
    /^Unsupported currency selection$/,
    /^Compare up to four products at a time$/,
  ];
  if (safeBadRequestPatterns.some((pattern) => pattern.test(raw))) {
    return { status: 400, message: raw };
  }
  return null;
}

/** Public errors must not leak private supplier economics or internal calculation details. */
export function publicApiError(error: unknown): NextResponse {
  if (error instanceof HttpBodyError) {
    return NextResponse.json(
      { error: error.status === 413 ? "Request body is too large" : "Request body timed out" },
      { status: error.status, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    );
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      {
        error: "Invalid input",
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      { status: 400, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    );
  }
  const raw = error instanceof Error ? error.message : "Request failed";
  const headers = { "Cache-Control": "no-store, private", Vary: "Cookie" };
  const expected = error instanceof Error ? expectedPublicError(raw) : null;
  if (!expected) {
    // SQLite/filesystem/runtime text is operational evidence, not public API
    // content. Log it server-side and return a generic failure.
    console.error("Unexpected public shop API failure", error);
    return NextResponse.json({ error: "The shop service is temporarily unavailable" }, { status: 500, headers });
  }
  return NextResponse.json({ error: expected.message }, { status: expected.status, headers });
}

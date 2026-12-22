import "server-only";

import { DisabledPaymentProvider } from "./disabled";
import { StripeShopPaymentProvider } from "./stripe";
import type { RetrievedProviderCheckout, ShopPaymentProvider } from "./types";

/**
 * No real provider is activated here. Even if SHOP_PAYMENT_PROVIDER is set,
 * provider-specific approval, credentials, webhook signing and reconciliation
 * must be implemented and tested before checkout is enabled.
 */
export function getPaymentProvider(): ShopPaymentProvider {
  // Adapter construction is allowed, but isEnabled() remains false until written
  // provider approval evidence, server-only credentials and webhook signing are
  // configured. SHOP_CHECKOUT_ENABLED separately controls customer activation.
  if (process.env.SHOP_PAYMENT_PROVIDER === "stripe") return new StripeShopPaymentProvider();
  return new DisabledPaymentProvider();
}

export function canonicalPaymentBaseUrl(): string | null {
  const raw = process.env.APP_BASE_URL?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    // Random quick-tunnel names change between runs and cannot be registered as
    // a stable payment/webhook origin.
    if (url.hostname.endsWith(".trycloudflare.com")) return null;
    if (process.env.NODE_ENV === "production" && (url.protocol !== "https:" || loopback)) return null;
    if (loopback && process.env.SHOP_ALLOW_LOCAL_CHECKOUT_URLS !== "true") return null;
    if (!["https:", "http:"].includes(url.protocol)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** A payment failure is terminal only when its hosted checkout can no longer be retried. */
export function terminalFailureStatusForRetrievedCheckout(
  checkout: Pick<RetrievedProviderCheckout, "status" | "paymentStatus">,
): "failed" | "expired" | "cancelled" | null {
  const status = checkout.status.toLowerCase();
  const paymentStatus = checkout.paymentStatus?.toLowerCase() ?? null;
  if (status === "expired") return "expired";
  if (["cancelled", "canceled"].includes(status)) return "cancelled";
  if (status === "failed") return "failed";
  // Stripe checkout.session.async_payment_failed is terminal when the hosted
  // session completed without payment. An open session remains customer-retryable.
  if (status === "complete" && paymentStatus === "unpaid") return "failed";
  return null;
}

export function checkoutPubliclyEnabled(): boolean {
  // A canonical stable HTTPS origin is part of payment activation: hosted
  // success/cancel links and registered webhooks must never point at loopback
  // or an ephemeral quick-tunnel hostname selected after process startup.
  return process.env.SHOP_CHECKOUT_ENABLED === "true" && getPaymentProvider().isEnabled() && canonicalPaymentBaseUrl() !== null;
}

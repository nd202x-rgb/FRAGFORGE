import "server-only";

import { stripeFetch, verifyStripeWebhook } from "../../stripe";
import type {
  PaymentCheckoutRequest,
  PaymentCheckoutResult,
  RetrievedProviderCheckout,
  RetrievedProviderPayment,
  RetrievedProviderRefund,
  ShopPaymentProvider,
  VerifiedPaymentEvent,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

function missingConfiguration(): string[] {
  const missing: string[] = [];
  if (!process.env.STRIPE_SECRET_KEY) missing.push("STRIPE_SECRET_KEY");
  if (!process.env.SHOP_STRIPE_WEBHOOK_SECRET) missing.push("SHOP_STRIPE_WEBHOOK_SECRET");
  if (process.env.SHOP_PAYMENT_PROVIDER_APPROVED !== "true") missing.push("SHOP_PAYMENT_PROVIDER_APPROVED=true after written provider approval");
  if (!process.env.SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE?.trim()) missing.push("SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE evidence note/reference");
  return missing;
}

function isoFromUnix(value: unknown): string | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return new Date(numeric * 1000).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Concrete Stripe hosted-checkout adapter. It is deliberately inert until the
 * owner records written provider approval evidence and server-only credentials.
 * Enabling configuration is not a claim that Stripe underwriting approves this
 * Sri Lankan dropshipping model; docs/payment-provider-investigation-sri-lanka.md
 * remains the launch gate.
 */
export class StripeShopPaymentProvider implements ShopPaymentProvider {
  name = "stripe";

  isEnabled(): boolean {
    return missingConfiguration().length === 0;
  }

  disabledReason(): string | null {
    const missing = missingConfiguration();
    return missing.length > 0
      ? `Stripe commerce checkout is disabled pending: ${missing.join(", ")}`
      : null;
  }

  configuredLiveMode(): boolean | null {
    const key = process.env.STRIPE_SECRET_KEY ?? "";
    if (key.startsWith("sk_live") || key.startsWith("rk_live")) return true;
    if (key.startsWith("sk_test") || key.startsWith("rk_test")) return false;
    return null;
  }

  async createCheckout(request: PaymentCheckoutRequest): Promise<PaymentCheckoutResult> {
    if (!this.isEnabled()) {
      return { provider: this.name, checkoutId: null, checkoutUrl: null, status: "disabled", disabledReason: this.disabledReason() ?? "Stripe commerce checkout is not enabled" };
    }
    const expiresAt = Math.floor((Date.now() + 23 * 60 * 60_000) / 1000);
    const body = new URLSearchParams({
      mode: "payment",
      // Restrict the adapter to card-only synchronous hosted capture. Stripe's
      // asynchronous bank/wallet methods can remain processing after checkout
      // expiry; allowing them would make finite supplier-stock holds depend on
      // an unbounded asynchronous outcome. The reconciliation layer still has
      // a defense-in-depth provider_processing state for card edge cases.
      "payment_method_types[0]": "card",
      client_reference_id: request.orderNumber,
      customer_email: request.customerEmail,
      success_url: request.successUrl,
      cancel_url: request.cancelUrl,
      expires_at: String(expiresAt),
      "metadata[orderNumber]": request.orderNumber,
      "payment_intent_data[metadata][orderNumber]": request.orderNumber,
      "payment_intent_data[capture_method]": "automatic",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": request.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(request.amountMinor),
      "line_items[0][price_data][product_data][name]": `FragForge order ${request.orderNumber}`,
    });
    const session = await stripeFetch("/checkout/sessions", {
      body,
      headers: { "Idempotency-Key": request.idempotencyKey },
    });
    const configuredMode = this.configuredLiveMode();
    const sessionMode = session.livemode === undefined ? null : Boolean(session.livemode);
    if (configuredMode !== null && sessionMode !== null && configuredMode !== sessionMode) {
      throw new Error("Stripe checkout live/test mode does not match the configured secret key");
    }
    return {
      provider: this.name,
      checkoutId: session.id ?? null,
      checkoutUrl: session.url ?? null,
      status: "created",
      expiresAt: isoFromUnix(session.expires_at ?? expiresAt),
      liveMode: sessionMode ?? configuredMode ?? false,
    };
  }

  async retrieveCheckout(providerCheckoutId: string): Promise<RetrievedProviderCheckout> {
    const session = await stripeFetch(`/checkout/sessions/${encodeURIComponent(providerCheckoutId)}`);
    return {
      status: String(session.status ?? "unknown"),
      paymentStatus: session.payment_status == null ? null : String(session.payment_status),
      orderNumber: String(session.metadata?.orderNumber ?? session.client_reference_id ?? ""),
      providerPaymentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
      expiresAt: isoFromUnix(session.expires_at),
      liveMode: Boolean(session.livemode),
    };
  }

  async retrievePayment(providerPaymentId: string): Promise<RetrievedProviderPayment> {
    const payment = await stripeFetch(`/payment_intents/${encodeURIComponent(providerPaymentId)}`);
    let cumulativeRefundedMinor = 0;
    if (typeof payment.latest_charge === "string" && payment.latest_charge) {
      const charge = await stripeFetch(`/charges/${encodeURIComponent(payment.latest_charge)}`);
      cumulativeRefundedMinor = Number(charge.amount_refunded ?? 0);
    }
    // Stripe Checkout Sessions can be listed by their payment intent. This
    // server-to-server lookup restores the exact hosted-checkout linkage that
    // payment/refund webhook objects do not themselves carry.
    let providerCheckoutId: string | null = null;
    try {
      const sessions = await stripeFetch(`/checkout/sessions?payment_intent=${encodeURIComponent(providerPaymentId)}&limit=1`);
      const session = Array.isArray(sessions.data) ? sessions.data[0] : null;
      providerCheckoutId = typeof session?.id === "string" ? session.id : null;
    } catch {
      providerCheckoutId = null;
    }
    return {
      status: String(payment.status ?? "unknown"),
      amountMinor: Number(payment.amount ?? payment.amount_received ?? 0),
      currency: String(payment.currency ?? "").toUpperCase(),
      cumulativeRefundedMinor,
      orderNumber: String(payment.metadata?.orderNumber ?? ""),
      providerCheckoutId,
      liveMode: Boolean(payment.livemode),
    };
  }

  async retrieveRefund(providerPaymentId: string, providerRefundId: string): Promise<RetrievedProviderRefund> {
    const refund = await stripeFetch(`/refunds/${encodeURIComponent(providerRefundId)}`);
    return {
      refundId: String(refund.id ?? ""),
      providerPaymentId: String(refund.payment_intent ?? ""),
      status: String(refund.status ?? "unknown"),
      amountMinor: Number(refund.amount ?? 0),
      currency: String(refund.currency ?? "").toUpperCase(),
      liveMode: Boolean(refund.livemode),
    };
  }

  async verifyWebhook(body: string, signature: string | null): Promise<VerifiedPaymentEvent> {
    const secret = process.env.SHOP_STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new Error("SHOP_STRIPE_WEBHOOK_SECRET is not configured");
    const event = verifyStripeWebhook(body, signature, secret) as any;
    const object = event?.data?.object;
    if (!event?.id || !event?.type || !object) throw new Error("Malformed Stripe commerce webhook");
    const type = String(event.type);
    const base = {
      provider: this.name,
      providerEventId: String(event.id),
      type,
      liveMode: Boolean(event.livemode ?? object.livemode),
      rawPayloadJson: body,
    };

    if (type.startsWith("checkout.session.")) {
      return {
        ...base,
        providerPaymentId: typeof object.payment_intent === "string" ? object.payment_intent : null,
        providerCheckoutId: String(object.id ?? ""),
        orderNumber: String(object.metadata?.orderNumber ?? object.client_reference_id ?? ""),
        amountMinor: Number(object.amount_total ?? 0),
        currency: String(object.currency ?? "").toUpperCase(),
      };
    }

    if (type.startsWith("payment_intent.")) {
      return {
        ...base,
        providerPaymentId: String(object.id ?? ""),
        providerCheckoutId: null,
        orderNumber: String(object.metadata?.orderNumber ?? ""),
        amountMinor: Number(object.amount ?? object.amount_received ?? 0),
        currency: String(object.currency ?? "").toUpperCase(),
      };
    }

    if (type.startsWith("refund.") || type === "charge.refund.updated") {
      const paymentId = String(object.payment_intent ?? "");
      if (!paymentId) throw new Error("Stripe refund event missing payment intent");
      const payment = await this.retrievePayment(paymentId);
      if (!payment.providerCheckoutId) throw new Error("Stripe refund payment could not be linked to an originating checkout session");
      return {
        ...base,
        providerPaymentId: paymentId,
        providerCheckoutId: payment.providerCheckoutId,
        providerRefundId: String(object.id ?? ""),
        orderNumber: payment.orderNumber,
        amountMinor: Number(object.amount ?? 0),
        currency: String(object.currency ?? "").toUpperCase(),
      };
    }

    if (type === "charge.refunded") {
      const paymentId = String(object.payment_intent ?? "");
      const refunds = Array.isArray(object.refunds?.data) ? [...object.refunds.data] : [];
      refunds.sort((a, b) => Number(b.created ?? 0) - Number(a.created ?? 0));
      const refundObject = refunds[0];
      if (!paymentId || !refundObject?.id) throw new Error("Stripe charge refund event missing payment/refund identifiers");
      const payment = await this.retrievePayment(paymentId);
      if (!payment.providerCheckoutId) throw new Error("Stripe refund payment could not be linked to an originating checkout session");
      return {
        ...base,
        providerPaymentId: paymentId,
        providerCheckoutId: payment.providerCheckoutId,
        providerRefundId: String(refundObject.id),
        orderNumber: payment.orderNumber,
        amountMinor: Number(refundObject.amount ?? 0),
        currency: String(refundObject.currency ?? object.currency ?? "").toUpperCase(),
      };
    }

    throw new Error(`Unsupported Stripe commerce webhook event type ${type}`);
  }

  async refund(providerPaymentId: string, amountMinor?: number, idempotencyKey?: string, reason?: string): Promise<{ refundId: string; status: string }> {
    const body = new URLSearchParams({ payment_intent: providerPaymentId });
    if (amountMinor !== undefined) body.set("amount", String(amountMinor));
    if (reason?.trim()) {
      // Stripe reason enum is coarse, so preserve the exact administrator-entered
      // operational explanation in provider metadata as well as local audit logs.
      body.set("metadata[admin_reason]", reason.trim().slice(0, 500));
      if (/customer|buyer|requested/i.test(reason)) body.set("reason", "requested_by_customer");
    }
    const refund = await stripeFetch("/refunds", {
      body,
      headers: { "Idempotency-Key": idempotencyKey ?? `refund:${providerPaymentId}:${amountMinor ?? "full"}` },
    });
    return { refundId: String(refund.id ?? ""), status: String(refund.status ?? "unknown") };
  }

  async cancelOrExpire(providerCheckoutId: string): Promise<{ status: string }> {
    const current = await this.retrieveCheckout(providerCheckoutId).catch(() => null);
    if (current && ["expired", "cancelled", "canceled"].includes(current.status)) return { status: current.status };
    if (current?.providerPaymentId) {
      const payment = await this.retrievePayment(current.providerPaymentId).catch(() => null);
      if (payment?.status === "processing") {
        throw new Error("Stripe payment is still processing and the checkout cannot be safely expired or replaced");
      }
    }
    const session = await stripeFetch(`/checkout/sessions/${encodeURIComponent(providerCheckoutId)}/expire`, {
      method: "POST",
    });
    return { status: String(session.status ?? "expired") };
  }
}

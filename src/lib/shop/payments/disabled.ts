import "server-only";

import type {
  PaymentCheckoutRequest,
  PaymentCheckoutResult,
  ShopPaymentProvider,
  VerifiedPaymentEvent,
} from "./types";

const REASON =
  "Card checkout is disabled until a payment provider approves this business model, server-only credentials are configured, webhook verification passes sandbox testing, and live payout reconciliation is completed.";

export class DisabledPaymentProvider implements ShopPaymentProvider {
  name = "disabled";

  isEnabled(): boolean {
    return false;
  }

  disabledReason(): string {
    return REASON;
  }

  async createCheckout(request: PaymentCheckoutRequest): Promise<PaymentCheckoutResult> {
    return {
      provider: this.name,
      checkoutId: null,
      checkoutUrl: null,
      status: "disabled",
      disabledReason: `${REASON} Order ${request.orderNumber} remains unpaid.`,
    };
  }

  async retrieveCheckout(): Promise<import("./types").RetrievedProviderCheckout> {
    throw new Error(REASON);
  }

  async retrievePayment(): Promise<import("./types").RetrievedProviderPayment> {
    throw new Error(REASON);
  }

  async retrieveRefund(): Promise<import("./types").RetrievedProviderRefund> {
    throw new Error(REASON);
  }

  async verifyWebhook(): Promise<VerifiedPaymentEvent> {
    throw new Error(REASON);
  }

  async refund(): Promise<{ refundId: string; status: string }> {
    throw new Error(REASON);
  }

  async cancelOrExpire(): Promise<{ status: string }> {
    return { status: "disabled" };
  }
}

export function paymentDisabledState(): { enabled: false; reason: string } {
  return { enabled: false, reason: REASON };
}

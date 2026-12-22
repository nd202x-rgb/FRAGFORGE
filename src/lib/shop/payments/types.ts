export interface PaymentCheckoutRequest {
  orderId: number;
  orderNumber: string;
  amountMinor: number;
  currency: string;
  customerEmail: string;
  idempotencyKey: string;
  successUrl: string;
  cancelUrl: string;
}

export interface PaymentCheckoutResult {
  provider: string;
  checkoutId: string | null;
  checkoutUrl: string | null;
  status: "created" | "disabled";
  disabledReason?: string;
  /** Provider/session expiry when known; local recovery otherwise uses a bounded conservative lifetime. */
  expiresAt?: string | null;
  /** Provider-authoritative live/test mode for the created checkout. */
  liveMode?: boolean;
}

export interface VerifiedPaymentEvent {
  provider: string;
  providerEventId: string;
  providerPaymentId: string | null;
  /** Provider checkout/session identifier, when the provider uses one. */
  providerCheckoutId: string | null;
  /** Provider refund object identifier for refund events. Required before refund reconciliation. */
  providerRefundId?: string | null;
  /** Provider-verified order reference metadata; browser return URLs are never trusted. */
  orderNumber: string;
  type: string;
  amountMinor: number;
  currency: string;
  /** Provider-authoritative live/test mode. Stripe always supplies this; reconciliation rejects mismatches. */
  liveMode?: boolean;
  rawPayloadJson: string;
}

export interface RetrievedProviderCheckout {
  status: string;
  /** Provider payment status when the checkout system exposes one (for example Stripe paid/unpaid/no_payment_required). */
  paymentStatus?: string | null;
  orderNumber: string;
  providerPaymentId: string | null;
  expiresAt: string | null;
  liveMode?: boolean;
}

export interface RetrievedProviderPayment {
  status: string;
  amountMinor: number;
  currency: string;
  /** Provider-confirmed cumulative amount refunded against this payment, in minor units. */
  cumulativeRefundedMinor: number;
  /** Server-to-server provider metadata proving which merchant order the payment belongs to. */
  orderNumber: string;
  providerCheckoutId: string | null;
  liveMode?: boolean;
}

export interface RetrievedProviderRefund {
  refundId: string;
  providerPaymentId: string;
  /** Must be a terminal successful state such as succeeded/refunded/completed. */
  status: string;
  amountMinor: number;
  currency: string;
  liveMode?: boolean;
}

/**
 * Provider-neutral commerce payment contract. Implementations must use hosted
 * checkout or provider tokenization and must never receive raw card data.
 */
export interface ShopPaymentProvider {
  name: string;
  isEnabled(): boolean;
  disabledReason(): string | null;
  /** Live/test mode implied by server-only provider configuration when knowable before checkout creation. */
  configuredLiveMode?(): boolean | null;
  createCheckout(request: PaymentCheckoutRequest): Promise<PaymentCheckoutResult>;
  retrieveCheckout(providerCheckoutId: string): Promise<RetrievedProviderCheckout>;
  retrievePayment(providerPaymentId: string): Promise<RetrievedProviderPayment>;
  retrieveRefund(providerPaymentId: string, providerRefundId: string): Promise<RetrievedProviderRefund>;
  verifyWebhook(body: string, signature: string | null): Promise<VerifiedPaymentEvent>;
  refund(providerPaymentId: string, amountMinor?: number, idempotencyKey?: string, reason?: string): Promise<{ refundId: string; status: string }>;
  cancelOrExpire(providerCheckoutId: string): Promise<{ status: string }>;
}

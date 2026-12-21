import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { getDb } from "../../db";
import { getPaymentProvider } from "./index";
import { assertCustomerSafeNote } from "../privacy";

const refundSchema = z.object({
  amountMinor: z.number().int().positive().optional(),
  reason: z.string().max(500).default(""),
});

/** Initiates a provider-side refund without prematurely changing local order/payment state. */
export async function initiateProviderRefundForOrder(options: {
  orderId: number;
  input: unknown;
  db?: DatabaseSync;
}): Promise<{ initiated: true; refundId: string; providerStatus: string; message: string }> {
  const input = refundSchema.parse(options.input);
  assertCustomerSafeNote(input.reason, "refund reason");
  const db = options.db ?? getDb();
  const order = db
    .prepare("SELECT id, order_number, total_minor, currency, payment_status FROM shop_orders WHERE id = ?")
    .get(options.orderId) as
    | { id: number; order_number: string; total_minor: number; currency: string; payment_status: string }
    | undefined;
  if (!order) throw new Error("Order not found");
  if (!["paid", "partially_refunded"].includes(order.payment_status)) {
    throw new Error("Only a provider-verified paid payment can be refunded");
  }
  const payment = db
    .prepare(
      `SELECT id, provider, status, amount_minor, currency, provider_payment_id, refunded_minor
       FROM shop_payments WHERE order_id = ? AND status IN ('paid','partially_refunded')
         AND COALESCE(reconciliation_state, '') NOT LIKE 'duplicate_capture%'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(options.orderId) as
    | { id: number; provider: string; status: string; amount_minor: number; currency: string; provider_payment_id: string | null; refunded_minor: number }
    | undefined;
  if (!payment?.provider_payment_id) {
    throw new Error("The reconciled provider payment identifier is missing; refund requires manual provider reconciliation");
  }
  if (payment.currency !== order.currency || payment.amount_minor !== order.total_minor) {
    throw new Error("Payment/order amount or currency mismatch; refund requires manual reconciliation");
  }
  const remainingMinor = payment.amount_minor - payment.refunded_minor;
  const amountMinor = input.amountMinor ?? remainingMinor;
  if (remainingMinor <= 0) throw new Error("Payment is already fully refunded according to provider reconciliation");
  if (amountMinor > remainingMinor) throw new Error("Refund amount exceeds the remaining captured amount");

  const provider = getPaymentProvider();
  if (!provider.isEnabled() || provider.name !== payment.provider) {
    throw new Error("Originating payment provider is not enabled/configured; refund cannot be initiated from this deployment");
  }
  const refund = await provider.refund(
    payment.provider_payment_id,
    amountMinor,
    `refund:order:${order.id}:payment:${payment.id}:base:${payment.refunded_minor}:amount:${amountMinor}`,
    input.reason,
  );
  if (!refund.refundId) throw new Error("Payment provider did not return a refund object identifier");
  // Deliberately no shop_orders/shop_payments mutation here. Even a successful
  // provider API response is not enough for final accounting in this system:
  // the signed webhook plus exact refund-object retrieval must reconcile the
  // cumulative refunded total before customer-visible state changes.
  return {
    initiated: true,
    refundId: refund.refundId,
    providerStatus: refund.status,
    message:
      "Refund initiated with the payment provider. Local payment/order state will change only after signed webhook verification and server-to-server refund reconciliation.",
  };
}

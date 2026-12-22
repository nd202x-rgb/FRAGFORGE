import { getPaymentProvider, terminalFailureStatusForRetrievedCheckout } from "@/lib/shop/payments";
import { recordVerifiedCheckoutTerminalEvent, recordVerifiedPaidEvent, recordVerifiedPaymentProcessingEvent, recordVerifiedRefundEvent, recordVerifiedRetryablePaymentFailureEvent } from "@/lib/shop/payments/reconcile";
import { getDb } from "@/lib/db";
import { sendDueEmails } from "@/lib/shop/email";
import { boundedBodyErrorResponse, readBoundedRequestText } from "@/lib/http-body";

export const dynamic = "force-dynamic";

function assertSameLiveMode(local: boolean | undefined, provider: boolean | undefined, label: string): void {
  if (local !== undefined && provider !== undefined && local !== provider) {
    throw new Error(`Provider live/test mode mismatch during ${label}`);
  }
}

/**
 * Generic provider webhook boundary. It performs signature verification and
 * server-to-server retrieval before touching order state. No provider is enabled
 * yet, so the disabled adapter fails closed with 503 rather than trusting posts.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/shop/payments/[provider]/webhook">) {
  const { provider: requestedProvider } = await ctx.params;
  const provider = getPaymentProvider();
  if (!provider.isEnabled() || provider.name !== requestedProvider) {
    return Response.json(
      {
        error: "Payment webhooks are disabled until a provider approves this business and signed webhook credentials are configured",
      },
      { status: 503 },
    );
  }

  try {
    // Payment-provider events are small signed JSON documents. Enforce a hard
    // streaming byte/time cap before signature verification so oversized or
    // slow chunked posts cannot accumulate in memory merely to be rejected.
    const body = await readBoundedRequestText(request, { maxBytes: 256 * 1024, timeoutMs: 10_000 });
    const signature =
      request.headers.get("x-payment-signature") ??
      request.headers.get("stripe-signature") ??
      request.headers.get("x-webhook-signature");
    const event = await provider.verifyWebhook(body, signature);
    const eventType = event.type.toLowerCase();
    const order = getDb()
      .prepare("SELECT id FROM shop_orders WHERE order_number = ?")
      .get(event.orderNumber) as { id: number } | undefined;
    if (!order) throw new Error("Order not found for verified payment webhook");

    // payment_intent.payment_failed is terminal payment-attempt evidence even
    // though it is not a checkout/session event. Reconcile the exact payment
    // server-to-server, restore its originating hosted-checkout binding, and
    // close only the matching unpaid local attempt as failed.
    if (eventType.startsWith("payment_intent.") && eventType.includes("failed")) {
      if (!event.providerPaymentId) throw new Error("Payment-failure webhook did not include a provider payment id");
      const failedPayment = await provider.retrievePayment(event.providerPaymentId);
      if (failedPayment.currency !== event.currency) {
        throw new Error("Provider payment-failure currency does not match server-to-server reconciliation");
      }
      if (failedPayment.orderNumber !== event.orderNumber) {
        throw new Error("Provider payment-failure order metadata does not match the webhook order reference");
      }
      assertSameLiveMode(failedPayment.liveMode, event.liveMode, "payment-failure reconciliation");
      if (failedPayment.amountMinor !== event.amountMinor) {
        throw new Error("Provider payment-failure amount does not match server-to-server reconciliation");
      }
      if (!failedPayment.providerCheckoutId) {
        throw new Error("Provider payment failure could not be linked to the originating checkout session");
      }
      if (["paid", "succeeded", "captured", "completed"].includes(failedPayment.status)) {
        throw new Error("Server-to-server reconciliation contradicts the claimed payment failure");
      }
      // Webhook ordering is not guaranteed. If server-to-server state says this
      // payment has already been retried into processing, the delayed decline is
      // stale evidence and must not clear the processing marker that protects stock.
      if (failedPayment.status === "processing") {
        const processing = recordVerifiedPaymentProcessingEvent({
          orderId: order.id,
          event: { ...event, providerCheckoutId: failedPayment.providerCheckoutId },
        });
        return Response.json({ received: true, processed: true, replay: processing.replay, paymentState: "processing" });
      }
      // A card decline inside hosted checkout is not terminal when the provider
      // keeps the same checkout open for retry. Closing the local attempt here
      // would let a replacement session coexist with the still-payable original.
      const checkoutState = await provider.retrieveCheckout(failedPayment.providerCheckoutId);
      if (checkoutState.orderNumber !== event.orderNumber) {
        throw new Error("Provider payment-failure checkout metadata does not match the webhook order reference");
      }
      assertSameLiveMode(checkoutState.liveMode, event.liveMode, "payment-failure checkout reconciliation");
      const failureTerminalStatus = terminalFailureStatusForRetrievedCheckout(checkoutState);
      if (!failureTerminalStatus) {
        const retryable = recordVerifiedRetryablePaymentFailureEvent({
          orderId: order.id,
          event: { ...event, providerCheckoutId: failedPayment.providerCheckoutId },
        });
        return Response.json({
          received: true,
          processed: true,
          replay: retryable.replay,
          reason: "Hosted checkout remains open for customer retry",
          checkoutState: checkoutState.status,
        });
      }
      const result = recordVerifiedCheckoutTerminalEvent({
        orderId: order.id,
        event: { ...event, providerCheckoutId: failedPayment.providerCheckoutId },
        terminalStatus: failureTerminalStatus,
      });
      return Response.json({ received: true, processed: true, replay: result.replay, checkoutState: failureTerminalStatus });
    }

    // Hosted checkout expiry/cancellation is a first-class recovery event, not
    // merely an unpaid state to reject. Retrieve the provider checkout server-
    // to-server as well as verifying the signature before closing the attempt.
    const terminalStatus = /(?:checkout|session).*(expired)/.test(eventType)
      ? "expired" as const
      : /(?:checkout|session).*(cancelled|canceled)/.test(eventType)
        ? "cancelled" as const
        : /(?:checkout|session).*(failed)/.test(eventType)
          ? "failed" as const
          : null;
    if (terminalStatus) {
      if (!event.providerCheckoutId) throw new Error("Terminal checkout webhook did not include a provider checkout id");
      const checkoutState = await provider.retrieveCheckout(event.providerCheckoutId);
      if (checkoutState.orderNumber !== event.orderNumber) {
        throw new Error("Provider checkout order metadata does not match the terminal webhook");
      }
      assertSameLiveMode(checkoutState.liveMode, event.liveMode, "terminal checkout reconciliation");
      const retrievedStatus = checkoutState.status.toLowerCase();
      const retrievedPaymentStatus = checkoutState.paymentStatus?.toLowerCase() ?? null;
      const statusMatches =
        (terminalStatus === "expired" && ["expired", "cancelled", "canceled"].includes(retrievedStatus)) ||
        (terminalStatus === "cancelled" && ["expired", "cancelled", "canceled"].includes(retrievedStatus)) ||
        (terminalStatus === "failed" &&
          (["failed", "expired", "cancelled", "canceled"].includes(retrievedStatus) ||
            // Stripe checkout.session.async_payment_failed occurs after the hosted
            // session itself is complete but server retrieval still reports the
            // payment as unpaid. That combination is terminal failure evidence;
            // an open/in-progress checkout is not terminal and must not be closed.
            (retrievedStatus === "complete" && retrievedPaymentStatus === "unpaid")));
      if (!statusMatches) throw new Error("Provider checkout is not in the terminal state claimed by the webhook");
      const result = recordVerifiedCheckoutTerminalEvent({ orderId: order.id, event, terminalStatus });
      return Response.json({ received: true, processed: true, replay: result.replay, checkoutState: terminalStatus });
    }

    if (!event.providerPaymentId) throw new Error("Verified webhook did not include a provider payment id");

    // Defense in depth: even a valid signature is reconciled against the provider's
    // server-to-server payment state before order state changes.
    const retrieved = await provider.retrievePayment(event.providerPaymentId);
    if (retrieved.currency !== event.currency) {
      throw new Error("Provider webhook currency does not match server-to-server reconciliation");
    }
    // The signed webhook alone is not enough to bind money to an order. The
    // provider's own server-to-server payment metadata must independently name
    // the same merchant order, and checkout/session identifiers must agree when
    // present. This prevents a valid event for one payment being replayed
    // against another order with the same amount and currency.
    if (retrieved.orderNumber !== event.orderNumber) {
      throw new Error("Provider payment order metadata does not match the webhook order reference");
    }
    assertSameLiveMode(retrieved.liveMode, event.liveMode, "payment reconciliation");
    if (
      event.providerCheckoutId &&
      retrieved.providerCheckoutId &&
      event.providerCheckoutId !== retrieved.providerCheckoutId
    ) {
      throw new Error("Provider checkout identifier does not match server-to-server reconciliation");
    }
    const boundEvent = {
      ...event,
      providerCheckoutId: event.providerCheckoutId ?? retrieved.providerCheckoutId,
    };
    if (eventType.includes("refund")) {
      if (!event.providerRefundId) throw new Error("Verified refund webhook did not include a provider refund object id");
      if (!["refunded", "partially_refunded", "paid", "succeeded", "captured", "completed"].includes(retrieved.status)) {
        return Response.json({ received: true, processed: false, reason: "Provider payment is not in a refundable state" });
      }
      // Never infer refund success from the event type. Retrieve the exact
      // refund object server-to-server and require a terminal successful state.
      const refund = await provider.retrieveRefund(event.providerPaymentId, event.providerRefundId);
      if (!["succeeded", "refunded", "completed"].includes(refund.status)) {
        return Response.json({ received: true, processed: false, reason: "Provider refund is not in a terminal successful state" });
      }
      if (refund.refundId !== event.providerRefundId || refund.providerPaymentId !== event.providerPaymentId) {
        throw new Error("Provider refund object does not match the webhook refund/payment identifiers");
      }
      if (refund.currency !== event.currency || refund.amountMinor !== event.amountMinor) {
        throw new Error("Provider refund amount or currency does not match server-to-server reconciliation");
      }
      assertSameLiveMode(refund.liveMode, event.liveMode, "refund reconciliation");
      if (event.amountMinor <= 0 || event.amountMinor > retrieved.amountMinor) {
        throw new Error("Provider refund amount is outside the reconciled payment amount");
      }
      if (
        !Number.isSafeInteger(retrieved.cumulativeRefundedMinor) ||
        retrieved.cumulativeRefundedMinor < refund.amountMinor ||
        retrieved.cumulativeRefundedMinor > retrieved.amountMinor
      ) {
        throw new Error("Provider-confirmed cumulative refund total is inconsistent with the reconciled payment");
      }
      const result = recordVerifiedRefundEvent({
        orderId: order.id,
        event: boundEvent,
        providerCumulativeRefundedMinor: retrieved.cumulativeRefundedMinor,
      });
      // Payment/refund notifications are queued transactionally during
      // reconciliation; attempt delivery immediately so they do not depend on
      // an administrator opening the outbox. Missing Resend configuration is
      // still recorded honestly rather than reported as sent.
      const emailDelivery = await sendDueEmails(4);
      return Response.json({ received: true, processed: true, replay: result.replay, refundState: result.refundState, emailDelivery });
    }

    if (retrieved.status === "processing") {
      const result = recordVerifiedPaymentProcessingEvent({ orderId: order.id, event: boundEvent });
      return Response.json({ received: true, processed: true, replay: result.replay, paymentState: "processing" });
    }

    if (!["paid", "succeeded", "captured", "completed"].includes(retrieved.status)) {
      return Response.json({ received: true, processed: false, reason: "Provider payment is not in a paid state" });
    }
    if (retrieved.amountMinor !== event.amountMinor) {
      throw new Error("Provider webhook amount does not match server-to-server reconciliation");
    }
    const result = recordVerifiedPaidEvent({ orderId: order.id, event: boundEvent });
    const emailDelivery = await sendDueEmails(4);
    return Response.json({ received: true, processed: true, replay: result.replay, emailDelivery });
  } catch (error) {
    const bodyError = boundedBodyErrorResponse(error);
    if (bodyError) return bodyError;
    // Provider webhook responses are part of the security boundary. SQLite,
    // reconciliation and adapter messages can disclose order/payment state or
    // implementation detail, so only an allowlisted generic validation failure
    // is returned. Operators inspect the server log for exact diagnostics.
    console.error("Payment webhook validation/processing failed", error);
    return Response.json({ error: "Payment webhook validation failed" }, { status: 400 });
  }
}

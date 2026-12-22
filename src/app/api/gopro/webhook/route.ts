import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { grantGoProFromVerifiedSession, missingGoProPaymentConfiguration, revokeGoProByStripeRefs, verifiedGoProCheckoutSession } from "@/lib/gopro";
import { stripeFetch, verifyStripeWebhook } from "@/lib/stripe";
import { boundedBodyErrorResponse, readBoundedRequestText } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */

function once(eventId: string, eventType: string): boolean {
  const result = getDb()
    .prepare("INSERT OR IGNORE INTO gopro_stripe_events (event_id, event_type) VALUES (?, ?)")
    .run(eventId, eventType);
  return Number(result.changes) === 1;
}

/**
 * Stripe-signed GO PRO lifecycle endpoint. Browser confirmation is only an
 * optimization; cancellation, non-payment, refund and chargeback revocation are
 * reconciled here so entitlement cannot remain after money/subscription failure.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Stripe webhook secret is not configured" }, { status: 503 });
  }
  let insertedEventId: string | null = null;
  try {
    // Stripe events are bounded before signature verification. The streaming
    // cap prevents unauthenticated oversized/chunked posts from consuming
    // memory merely to be rejected.
    const body = await readBoundedRequestText(request, { maxBytes: 256 * 1024, timeoutMs: 10_000 });
    const event = verifyStripeWebhook(body, request.headers.get("stripe-signature"), secret) as any;
    if (!event?.id || !event?.type) throw new Error("Malformed Stripe event");
    // A signed webhook is necessary but not sufficient for launch activation.
    // Check the grant-path launch gate before claiming the idempotency key so
    // provider/operator retry can still reconcile after approval evidence and
    // explicit owner enablement are completed. Revocation paths below remain
    // independent safety controls.
    if (event.type === "checkout.session.completed" && missingGoProPaymentConfiguration().length > 0) {
      return NextResponse.json({ received: true, processed: false, reason: "GO PRO payment flow is not explicitly enabled" }, { status: 503 });
    }
    if (!once(String(event.id), String(event.type))) {
      return NextResponse.json({ received: true, replay: true });
    }
    insertedEventId = String(event.id);

    if (event.type === "checkout.session.completed") {
      const sessionId = event.data?.object?.id;
      if (typeof sessionId !== "string") throw new Error("Checkout event missing session id");
      // The signed event is not sufficient by itself: retrieve the exact session
      // server-to-server and require captured payment + exact product/mode/amount.
      const session = await stripeFetch(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
      if (!verifiedGoProCheckoutSession(session)) throw new Error("Retrieved checkout session is not verified paid GO PRO evidence");
      const grant = await grantGoProFromVerifiedSession(session);
      return NextResponse.json({
        received: true,
        processed: grant.granted,
        ...(grant.granted ? {} : { reason: `subscription is ${grant.subscriptionStatus}` }),
      });
    }

    if (event.type === "customer.subscription.deleted") {
      const eventObject = event.data?.object ?? {};
      if (typeof eventObject.id !== "string") throw new Error("Subscription deletion event missing subscription id");
      // Retrieve the subscription server-to-server and require terminal cancellation
      // before removing entitlement.
      const subscription = await stripeFetch(`/subscriptions/${encodeURIComponent(eventObject.id)}`);
      if (subscription.status !== "canceled" && subscription.status !== "cancelled") {
        throw new Error("Retrieved subscription is not cancelled");
      }
      const revoked = revokeGoProByStripeRefs({ customer: subscription.customer, subscription: subscription.id });
      return NextResponse.json({ received: true, processed: true, revoked });
    }

    if (event.type === "invoice.payment_failed") {
      const eventObject = event.data?.object ?? {};
      if (typeof eventObject.id !== "string") throw new Error("Invoice payment-failure event missing invoice id");
      // The signed failure event plus server-retrieved invoice/customer/subscription
      // references are required; webhook payload fields alone are never trusted.
      const invoice = await stripeFetch(`/invoices/${encodeURIComponent(eventObject.id)}`);
      if (!invoice.customer && !invoice.subscription) throw new Error("Retrieved invoice has no subscription/customer reference");
      const revoked = revokeGoProByStripeRefs({ customer: invoice.customer, subscription: invoice.subscription });
      return NextResponse.json({ received: true, processed: true, revoked });
    }

    if (event.type === "charge.refunded") {
      const eventCharge = event.data?.object ?? {};
      if (typeof eventCharge.id !== "string") throw new Error("Refund event missing charge id");
      // Partial refunds do not necessarily cancel the whole monthly product;
      // revoke only when server retrieval proves the captured amount was fully refunded.
      const charge = await stripeFetch(`/charges/${encodeURIComponent(eventCharge.id)}`);
      if (Number(charge.amount_refunded) >= Number(charge.amount) && Number(charge.amount) > 0) {
        const revoked = revokeGoProByStripeRefs({ customer: charge.customer });
        return NextResponse.json({ received: true, processed: true, revoked });
      }
      return NextResponse.json({ received: true, processed: false, reason: "partial refund" });
    }

    if (event.type === "charge.dispute.created" || event.type === "charge.dispute.funds_withdrawn") {
      const eventDispute = event.data?.object ?? {};
      if (typeof eventDispute.id !== "string") throw new Error("Dispute event missing dispute id");
      const dispute = await stripeFetch(`/disputes/${encodeURIComponent(eventDispute.id)}`);
      let customer = dispute.customer;
      if (!customer && typeof dispute.charge === "string") {
        const charge = await stripeFetch(`/charges/${encodeURIComponent(dispute.charge)}`);
        customer = charge.customer;
      }
      if (!customer) throw new Error("Retrieved dispute has no customer reference");
      const revoked = revokeGoProByStripeRefs({ customer });
      return NextResponse.json({ received: true, processed: true, revoked });
    }

    return NextResponse.json({ received: true, processed: false, ignored: event.type });
  } catch (error) {
    const bodyError = boundedBodyErrorResponse(error);
    if (bodyError) return bodyError;
    // The event row is only a processing claim, not proof of success. Remove a
    // failed claim so Stripe/operator retry can reconcile instead of losing a
    // legitimate grant/revocation permanently.
    if (insertedEventId) {
      getDb().prepare("DELETE FROM gopro_stripe_events WHERE event_id = ?").run(insertedEventId);
    }
    console.error("GO PRO Stripe webhook rejected", error);
    return NextResponse.json({ error: "Webhook validation failed" }, { status: 400 });
  }
}

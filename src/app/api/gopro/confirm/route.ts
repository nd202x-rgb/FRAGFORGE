import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { stripeFetch } from "@/lib/stripe";
import { grantGoProFromVerifiedSession, missingGoProPaymentConfiguration, verifiedGoProCheckoutSession } from "@/lib/gopro";
import { readBoundedJson } from "@/lib/http-body";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  let json: { session_id?: string };
  try {
    json = await readBoundedJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!json.session_id || !json.session_id.startsWith("cs_")) {
    return NextResponse.json({ error: "Invalid session id" }, { status: 400 });
  }
  // Browser return/confirmation is part of the same launch-gated payment flow;
  // it must never become a backdoor grant path while owner enablement,
  // provider approval evidence or webhook-test attestations are incomplete.
  if (missingGoProPaymentConfiguration().length > 0) {
    return NextResponse.json(
      { error: "GO PRO payment confirmation is disabled until provider approval, webhook testing and explicit owner enablement are complete" },
      { status: 503 },
    );
  }
  try {
    const session = await stripeFetch(
      `/checkout/sessions/${encodeURIComponent(json.session_id)}`,
    );
    if (String(session.client_reference_id) !== String(user.id)) {
      return NextResponse.json({ error: "Session belongs to another account" }, { status: 403 });
    }
    if (verifiedGoProCheckoutSession(session, user.id)) {
      const grant = await grantGoProFromVerifiedSession(session);
      return NextResponse.json({
        pro: grant.granted,
        status: session.status,
        paymentStatus: session.payment_status ?? null,
        subscriptionStatus: grant.subscriptionStatus,
      });
    }
    // Subscription/asynchronous flows can reach a completed browser return before
    // capture. Only payment_status='paid' plus exact mode/amount/product metadata
    // is accepted here; otherwise the signed webhook must reconcile later.
    return NextResponse.json({ pro: false, status: session.status, paymentStatus: session.payment_status ?? null });
  } catch (error) {
    console.error("GO PRO payment confirmation provider reconciliation failed", error);
    return NextResponse.json({ error: "Payment provider confirmation could not be completed" }, { status: 502 });
  }
}

import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AuthUser } from "../../auth";
import { getDb } from "../../db";
import { canonicalPaymentBaseUrl, checkoutPubliclyEnabled, getPaymentProvider } from "./index";
import { ensureOrderPaymentStockHolds } from "../stock";

const hostedCheckoutSchema = z.object({
  orderNumber: z.string().regex(/^FF-\d{8}-[A-F0-9]{8}$/i),
  idempotencyKey: z.string().min(8).max(160),
});

export interface HostedCheckoutState {
  enabled: boolean;
  status: "disabled" | "created" | "existing";
  checkoutUrl: string | null;
  provider: string;
  message: string;
  idempotentReplay: boolean;
}

/**
 * Starts a provider-hosted payment attempt without ever touching card data.
 * The current provider registry intentionally resolves to the disabled adapter,
 * so in production today this returns an explicit disabled state before mutation.
 */
export async function createHostedCheckoutForOrder(options: {
  input: z.input<typeof hostedCheckoutSchema>;
  user: AuthUser;
  db?: DatabaseSync;
}): Promise<HostedCheckoutState> {
  const input = hostedCheckoutSchema.parse(options.input);
  const orderNumber = input.orderNumber.toUpperCase();
  const db = options.db ?? getDb();
  const provider = getPaymentProvider();
  if (!checkoutPubliclyEnabled()) {
    return {
      enabled: false,
      status: "disabled",
      checkoutUrl: null,
      provider: provider.name,
      message:
        provider.disabledReason() ??
        "Payment checkout is disabled until provider approval, credentials, webhook tests and payout reconciliation exist.",
      idempotentReplay: false,
    };
  }

  const order = db
    .prepare(
      `SELECT id, order_number, customer_email, total_minor, currency, status, payment_status
       FROM shop_orders WHERE order_number = ? AND user_id = ?`,
    )
    .get(orderNumber, options.user.id) as
    | {
        id: number;
        order_number: string;
        customer_email: string;
        total_minor: number;
        currency: string;
        status: string;
        payment_status: string;
      }
    | undefined;
  if (!order) throw new Error("Order not found");
  if (!["pending", "awaiting_payment"].includes(order.status) || !["unpaid", "pending", "failed", "expired"].includes(order.payment_status)) {
    throw new Error("Order is not payable in its current state");
  }

  // Payment attempts are immutable financial records. A replacement attempt is
  // always a new row with a fresh provider idempotency key; we never erase a
  // prior provider_checkout_id because late webhooks must remain bindable to
  // the exact checkout that was originally created.
  type AttemptRow = {
    id: number;
    status: string;
    provider_checkout_id: string | null;
    checkout_url: string | null;
    updated_at: string;
    expires_at: string | null;
    reconciliation_state: string | null;
  };
  const loadAttempts = () => db
    .prepare(
      `SELECT id, status, provider_checkout_id, checkout_url, updated_at, expires_at, reconciliation_state
       FROM shop_payments WHERE order_id = ? ORDER BY id ASC`,
    )
    .all(order.id) as AttemptRow[];
  const expiryMsFor = (attempt: AttemptRow) => {
    const fallbackExpiryMs = Date.parse(`${attempt.updated_at.replace(" ", "T")}Z`) + 24 * 60 * 60_000;
    return attempt.expires_at
      ? Date.parse(`${attempt.expires_at.replace(" ", "T")}Z`)
      : fallbackExpiryMs;
  };

  for (const attempt of loadAttempts()) {
    if (["paid", "partially_refunded", "refunded"].includes(attempt.status)) {
      throw new Error("Order already has a reconciled payment attempt");
    }
    if (attempt.status !== "created" || !attempt.provider_checkout_id) continue;
    if (attempt.reconciliation_state === "provider_processing") {
      throw new Error(
        "The payment provider is still processing the existing payment. No replacement checkout can be created until Stripe reports a terminal success or failure outcome.",
      );
    }
    const expiryMs = expiryMsFor(attempt);
    if (Number.isFinite(expiryMs) && expiryMs > Date.now()) {
      return {
        enabled: true,
        status: "existing",
        checkoutUrl: attempt.checkout_url,
        provider: provider.name,
        message: "Existing active hosted checkout attempt reused.",
        idempotentReplay: true,
      };
    }

    // A hosted provider page is not dead merely because the customer closed a
    // browser tab. Before creating a replacement, ask the provider to cancel or
    // expire the exact checkout. If that call fails, do not risk two payable
    // sessions for one order; the operator/provider must reconcile first.
    try {
      await provider.cancelOrExpire(attempt.provider_checkout_id);
    } catch (error) {
      throw new Error(
        `The previous hosted checkout could not be safely expired/cancelled, so no replacement was created: ${error instanceof Error ? error.message : "provider error"}`,
      );
    }
    // Transition the old immutable attempt to a terminal state, but retain its
    // checkout id/URL/idempotency key forever for exact webhook reconciliation.
    const expiredAttempt = db.prepare(
      `UPDATE shop_payments SET status = 'expired', updated_at = datetime('now')
       WHERE id = ? AND status = 'created'
         AND COALESCE(reconciliation_state, '') != 'provider_processing'`,
    ).run(attempt.id);
    if (Number(expiredAttempt.changes) !== 1) {
      throw new Error("The previous hosted payment entered provider processing while expiry was being checked; no replacement checkout was created");
    }
    db.prepare(
      `UPDATE shop_orders SET payment_status = 'expired', updated_at = datetime('now')
       WHERE id = ? AND status IN ('pending','awaiting_payment') AND payment_status IN ('unpaid','pending','failed')
         AND NOT EXISTS (
           SELECT 1 FROM shop_payments processing_payment
           WHERE processing_payment.order_id = shop_orders.id
             AND processing_payment.reconciliation_state = 'provider_processing'
             AND processing_payment.status IN ('created','pending')
         )`,
    ).run(order.id);
  }

  // Rows can remain in pending if a process crashes between the local
  // reservation and the provider response. They are reservation placeholders,
  // not captured-payment records. A fresh replacement may be made only after a
  // conservative window; the late completion path below is state-guarded and
  // expires any orphaned provider checkout rather than resurrecting this row.
  // The validated client idempotency key is the provider-side identity for
  // this logical checkout operation. A browser/network retry therefore asks the
  // provider for the same session instead of creating duplicate payable sessions.
  const providerIdempotencyKey = `shop-hosted:${order.order_number}:${input.idempotencyKey}`.slice(0, 240);
  const configuredLiveMode = provider.configuredLiveMode?.() ?? false;
  const reservationKey = `hosted-checkout:${order.order_number}:${randomUUID()}`;
  db.exec("BEGIN IMMEDIATE");
  let reservationId: number;
  try {
    const currentOrder = db
      .prepare("SELECT status, payment_status FROM shop_orders WHERE id = ?")
      .get(order.id) as { status: string; payment_status: string } | undefined;
    if (
      !currentOrder ||
      !["pending", "awaiting_payment"].includes(currentOrder.status) ||
      !["unpaid", "pending", "failed", "expired"].includes(currentOrder.payment_status)
    ) {
      throw new Error("Order is not payable in its current state");
    }
    // A retry can only be financed if its finite stock hold is still active or
    // can be atomically re-acquired from the original immutable supply row.
    ensureOrderPaymentStockHolds(db, order.id);
    const attemptsInTransaction = loadAttempts();
    if (attemptsInTransaction.some((attempt) => attempt.reconciliation_state === "provider_processing")) {
      throw new Error("The payment provider is still processing the existing payment; wait for its terminal verified outcome");
    }
    const activeCreated = attemptsInTransaction.find((attempt) =>
      attempt.status === "created" && attempt.provider_checkout_id && expiryMsFor(attempt) > Date.now(),
    );
    if (activeCreated) throw new Error("An active hosted checkout already exists for this order");
    const recentPending = attemptsInTransaction.find((attempt) => {
      if (attempt.status !== "pending") return false;
      const updatedAtMs = Date.parse(`${attempt.updated_at.replace(" ", "T")}Z`);
      const ageMs = Number.isFinite(updatedAtMs) ? Date.now() - updatedAtMs : Number.POSITIVE_INFINITY;
      return ageMs < 10 * 60_000;
    });
    if (recentPending) {
      throw new Error("A hosted checkout is already being created for this order; retry shortly instead of creating another session");
    }
    db.prepare(
      `UPDATE shop_payments SET status = 'failed', updated_at = datetime('now')
       WHERE order_id = ? AND status = 'pending'`,
    ).run(order.id);
    const result = db.prepare(
      `INSERT INTO shop_payments (order_id, provider, status, amount_minor, currency, idempotency_key, provider_idempotency_key, live_mode)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
    ).run(order.id, provider.name, order.total_minor, order.currency, reservationKey, providerIdempotencyKey, configuredLiveMode ? 1 : 0);
    reservationId = Number(result.lastInsertRowid);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const baseUrl = canonicalPaymentBaseUrl();
  if (!baseUrl) {
    db.prepare("UPDATE shop_payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(reservationId);
    // No payable provider session exists, but the order itself is still unpaid
    // and retryable. Keep its bounded hold until expiry/terminal reconciliation
    // rather than releasing stock underneath a future retry.
    throw new Error("A canonical stable HTTPS APP_BASE_URL is required before hosted payment checkout can be created");
  }
  let checkout;
  try {
    checkout = await provider.createCheckout({
      orderId: order.id,
      orderNumber: order.order_number,
      amountMinor: order.total_minor,
      currency: order.currency,
      customerEmail: order.customer_email,
      idempotencyKey: providerIdempotencyKey,
      successUrl: `${baseUrl}/checkout/success?order=${encodeURIComponent(order.order_number)}`,
      cancelUrl: `${baseUrl}/orders/${encodeURIComponent(order.order_number)}`,
    });
  } catch (error) {
    db.prepare("UPDATE shop_payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(reservationId);
    // A provider transport failure is ambiguous: the provider may have created
    // the session despite the timeout/error. Keep the bounded stock hold in
    // place; a same-key retry uses the same provider idempotency identity and
    // terminal provider reconciliation/expiry is the safe release boundary.
    throw error;
  }
  if (checkout.status !== "created" || !checkout.checkoutId) {
    db.prepare("UPDATE shop_payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(reservationId);
    // A provider-disabled response is not a terminal customer-payment failure;
    // retain the bounded reservation for a corrected retry until normal expiry.
    return {
      enabled: false,
      status: "disabled",
      checkoutUrl: null,
      provider: provider.name,
      message: checkout.disabledReason ?? "Payment provider did not create a checkout session.",
      idempotentReplay: false,
    };
  }

  let publicationUnsafe = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    // Re-read and enforce the payable state in the same IMMEDIATE transaction
    // that publishes the provider checkout. The pre-provider read above is not
    // sufficient: cancellation or a verified payment can land while the network
    // call is in flight.
    const currentOrder = db
      .prepare("SELECT status, payment_status FROM shop_orders WHERE id = ?")
      .get(order.id) as { status: string; payment_status: string } | undefined;
    const processingAttempt = db
      .prepare(
        `SELECT id FROM shop_payments
         WHERE order_id = ? AND reconciliation_state = 'provider_processing' AND status IN ('created','pending')
         LIMIT 1`,
      )
      .get(order.id);
    const orderPayable = Boolean(
      currentOrder &&
      !processingAttempt &&
      ["pending", "awaiting_payment"].includes(currentOrder.status) &&
      ["unpaid", "pending", "failed", "expired"].includes(currentOrder.payment_status),
    );
    const publishResult = orderPayable
      ? db.prepare(
          `UPDATE shop_payments SET status = 'created', provider_checkout_id = ?, checkout_url = ?,
           amount_minor = ?, currency = ?, expires_at = ?, live_mode = ?, updated_at = datetime('now')
           WHERE id = ? AND status = 'pending'`,
        ).run(
          checkout.checkoutId,
          checkout.checkoutUrl,
          order.total_minor,
          order.currency,
          checkout.expiresAt ?? new Date(Date.now() + 24 * 60 * 60_000).toISOString().slice(0, 19).replace("T", " "),
          (checkout.liveMode ?? configuredLiveMode) ? 1 : 0,
          reservationId,
        )
      : { changes: 0 };
    const orderUpdateResult = Number(publishResult.changes) === 1
      ? db.prepare(
          `UPDATE shop_orders SET status = CASE WHEN status = 'pending' THEN 'awaiting_payment' ELSE status END,
           payment_status = 'pending', updated_at = datetime('now')
           WHERE id = ?
             AND status IN ('pending','awaiting_payment')
             AND payment_status IN ('unpaid','failed','expired','pending')`,
        ).run(order.id)
      : { changes: 0 };
    publicationUnsafe = Number(publishResult.changes) !== 1 || Number(orderUpdateResult.changes) !== 1;
    if (publicationUnsafe) {
      db.exec("ROLLBACK");
    } else {
      // Align finite-stock holds with the actual provider checkout lifetime,
      // plus a bounded reconciliation grace period for signed webhook delivery.
      // Holds therefore neither expire beneath a legitimately in-flight payment
      // nor remain indefinite when the hosted checkout is abandoned.
      db.prepare(
        `UPDATE shop_stock_reservations
         SET expires_at = datetime(?, '+2 hours')
         WHERE status = 'active'
           AND order_item_id IN (SELECT id FROM shop_order_items WHERE order_id = ?)`,
      ).run(
        checkout.expiresAt ?? new Date(Date.now() + 24 * 60 * 60_000).toISOString().slice(0, 19).replace("T", " "),
        order.id,
      );
      db.prepare(
        `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
         VALUES (?, 'awaiting_payment', 'Hosted payment checkout created', 'system', NULL)`,
      ).run(order.id);
      db.exec("COMMIT");
    }
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (publicationUnsafe) {
    // A slow provider response can arrive after the local order stopped being
    // payable or the reservation was superseded. Never leave that hosted session
    // able to collect money outside local reconciliation state.
    try {
      await provider.cancelOrExpire(checkout.checkoutId);
    } catch (error) {
      console.error("Unsafe/superseded hosted checkout could not be expired automatically", error);
    }
    // Do not leave an apparently in-flight local payment row after the provider
    // session has been voided/expired. It remains an immutable audit row and a
    // later bounded retry must use the validated client/provider idempotency key.
    // Crucially, do not release the order's stock hold here: the order may have
    // become paid, may have another legitimate in-flight checkout, or may simply
    // be retryable. Terminal payment/order reconciliation is the only safe stock
    // release boundary; otherwise bounded expiry performs cleanup.
    db.prepare(
      `UPDATE shop_payments SET status = 'failed', updated_at = datetime('now')
       WHERE id = ? AND status = 'pending'`,
    ).run(reservationId);
    throw new Error("The order stopped being payable or the hosted checkout reservation was superseded while the provider session was being created");
  }

  return {
    enabled: true,
    status: "created",
    checkoutUrl: checkout.checkoutUrl,
    provider: provider.name,
    message: "Hosted checkout created. Payment is not captured until a verified provider webhook is reconciled.",
    idempotentReplay: false,
  };
}

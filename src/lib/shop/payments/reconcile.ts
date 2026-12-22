import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { getDb } from "../../db";
import { queueOrderStatusUpdateForOrder } from "../email";
import { ensureOrderPaymentStockHolds, releaseExpiredStockReservations, releaseOrderStockReservations } from "../stock";
import type { VerifiedPaymentEvent } from "./types";

function assertPaymentOrderBinding(
  order: { order_number: string },
  payment: { provider_checkout_id: string | null; provider_payment_id: string | null },
  event: VerifiedPaymentEvent,
): void {
  if (order.order_number !== event.orderNumber) {
    throw new Error("Provider-verified payment order metadata does not match the local order");
  }
  // Real hosted checkout creation stores the originating provider checkout id
  // in shop_payments before the customer is sent to the provider. A webhook is
  // accepted only when it cryptographically/operationally resolves to that same
  // checkout. Amount/currency equality alone is never sufficient evidence.
  if (!payment.provider_checkout_id) {
    throw new Error("Originating provider checkout id is missing from the local payment attempt");
  }
  if (!event.providerCheckoutId || event.providerCheckoutId !== payment.provider_checkout_id) {
    throw new Error("Verified payment is not bound to the originating provider checkout");
  }
  if (payment.provider_payment_id && event.providerPaymentId !== payment.provider_payment_id) {
    throw new Error("Verified payment id does not match the originating payment attempt");
  }
}


type PaymentRow = {
  id: number;
  provider: string;
  amount_minor: number;
  currency: string;
  status: string;
  provider_checkout_id: string | null;
  provider_payment_id: string | null;
  refunded_minor: number;
  reconciliation_state: string | null;
  live_mode: number;
};

function paymentForVerifiedEvent(db: DatabaseSync, orderId: number, event: VerifiedPaymentEvent): PaymentRow | undefined {
  // Bind the event to the exact payment attempt that created the provider
  // checkout. Never use ORDER BY id DESC as a substitute: customers may retry
  // checkout creation, and webhook truth belongs to the checkout/payment ids.
  if (event.providerCheckoutId) {
    const exact = db
      .prepare(
        `SELECT id, provider, amount_minor, currency, status, provider_checkout_id, provider_payment_id, refunded_minor, reconciliation_state, live_mode
         FROM shop_payments WHERE order_id = ? AND provider = ? AND provider_checkout_id = ?
         ORDER BY id DESC LIMIT 1`,
      )
      .get(orderId, event.provider, event.providerCheckoutId) as PaymentRow | undefined;
    if (exact) return exact;
  }
  if (event.providerPaymentId) {
    return db
      .prepare(
        `SELECT id, provider, amount_minor, currency, status, provider_checkout_id, provider_payment_id, refunded_minor, reconciliation_state, live_mode
         FROM shop_payments WHERE order_id = ? AND provider = ? AND provider_payment_id = ?
         ORDER BY id DESC LIMIT 1`,
      )
      .get(orderId, event.provider, event.providerPaymentId) as PaymentRow | undefined;
  }
  return undefined;
}

function assertLiveModeMatches(payment: PaymentRow, event: VerifiedPaymentEvent): void {
  if (event.liveMode !== undefined && Boolean(payment.live_mode) !== event.liveMode) {
    throw new Error("Provider live/test mode does not match the local payment attempt; reconciliation is refused");
  }
}

function insertManualPaymentReview(
  db: DatabaseSync,
  orderId: number,
  paymentId: number,
  reviewType: "duplicate_capture" | "late_capture",
  reason: string,
): void {
  const existingReview = db
    .prepare(
      `SELECT id FROM shop_payment_manual_reviews
       WHERE payment_id = ? AND review_type = ? AND status IN ('pending','in_review') LIMIT 1`,
    )
    .get(paymentId, reviewType);
  if (existingReview) return;
  db.prepare(
    `INSERT INTO shop_payment_manual_reviews (order_id, payment_id, review_type, status, reason)
     VALUES (?, ?, ?, 'pending', ?)`,
  ).run(orderId, paymentId, reviewType, reason);
}

/**
 * Records a failed payment attempt inside a hosted checkout that the provider
 * keeps open for retry. It clears only the in-flight processing marker; the
 * checkout attempt remains created/payable and stock remains reserved.
 */
export function recordVerifiedRetryablePaymentFailureEvent(options: {
  orderId: number;
  event: VerifiedPaymentEvent;
  db?: DatabaseSync;
}): { replay: boolean } {
  const db = options.db ?? getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existingEvent = db
      .prepare("SELECT id FROM shop_payment_events WHERE provider = ? AND provider_event_id = ?")
      .get(options.event.provider, options.event.providerEventId) as { id: number } | undefined;
    if (existingEvent) {
      db.exec("COMMIT");
      return { replay: true };
    }
    const order = db
      .prepare("SELECT id, order_number, total_minor, currency, status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as
      | { id: number; order_number: string; total_minor: number; currency: string; status: string; payment_status: string }
      | undefined;
    if (!order) throw new Error("Order not found for retryable payment failure");
    if (!["pending", "awaiting_payment"].includes(order.status) || !["unpaid", "pending", "failed", "expired"].includes(order.payment_status)) {
      throw new Error("Retryable payment failure does not belong to a payable order state");
    }
    if (order.total_minor !== options.event.amountMinor || order.currency !== options.event.currency) {
      throw new Error("Retryable payment failure amount or currency does not match the order");
    }
    const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
    if (!payment) throw new Error("Payment attempt matching the retryable provider payment failure was not found");
    if (payment.provider !== options.event.provider) throw new Error("Payment provider mismatch");
    if (payment.amount_minor !== options.event.amountMinor || payment.currency !== options.event.currency) {
      throw new Error("Retryable payment failure attempt amount or currency mismatch");
    }
    if (["paid", "partially_refunded", "refunded"].includes(payment.status)) {
      throw new Error("A captured payment cannot regress to a retryable failure");
    }
    assertPaymentOrderBinding(order, payment, options.event);
    assertLiveModeMatches(payment, options.event);

    db.prepare(
      `INSERT INTO shop_payment_events (
        payment_id, order_id, provider, provider_event_id, event_type, signature_valid,
        processed, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    ).run(
      payment.id,
      options.orderId,
      options.event.provider,
      options.event.providerEventId,
      options.event.type,
      options.event.rawPayloadJson,
    );
    // The failed PaymentIntent is terminal, but the hosted checkout itself is
    // still retryable. Do not overwrite provider_payment_id: a later successful
    // provider payment must remain bindable instead of being pinned to failure.
    db.prepare(
      `UPDATE shop_payments SET reconciliation_state = NULL, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(payment.id);
    db.prepare(
      `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
       VALUES (?, 'awaiting_payment', 'A payment attempt failed, but the hosted checkout remains open for customer retry', 'payment_provider', NULL)`,
    ).run(options.orderId);
    db.exec("COMMIT");
    return { replay: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Records provider evidence that money movement is still processing. This is
 * deliberately not a paid state: finite stock remains locked until Stripe
 * reports a terminal outcome, and no replacement hosted checkout may be made.
 */
export function recordVerifiedPaymentProcessingEvent(options: {
  orderId: number;
  event: VerifiedPaymentEvent;
  db?: DatabaseSync;
}): { replay: boolean } {
  const db = options.db ?? getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existingEvent = db
      .prepare("SELECT id FROM shop_payment_events WHERE provider = ? AND provider_event_id = ?")
      .get(options.event.provider, options.event.providerEventId) as { id: number } | undefined;
    if (existingEvent) {
      db.exec("COMMIT");
      return { replay: true };
    }
    const order = db
      .prepare("SELECT id, order_number, total_minor, currency, status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as
      | { id: number; order_number: string; total_minor: number; currency: string; status: string; payment_status: string }
      | undefined;
    if (!order) throw new Error("Order not found for processing payment");
    if (!["pending", "awaiting_payment"].includes(order.status) || !["unpaid", "pending", "failed", "expired"].includes(order.payment_status)) {
      throw new Error("Processing payment does not belong to a payable order state");
    }
    if (order.total_minor !== options.event.amountMinor || order.currency !== options.event.currency) {
      throw new Error("Processing payment amount or currency does not match the order");
    }
    const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
    if (!payment) throw new Error("Payment attempt matching the processing provider payment was not found");
    if (payment.provider !== options.event.provider) throw new Error("Payment provider mismatch");
    if (payment.amount_minor !== options.event.amountMinor || payment.currency !== options.event.currency) {
      throw new Error("Processing payment attempt amount or currency mismatch");
    }
    if (["paid", "partially_refunded", "refunded"].includes(payment.status)) {
      throw new Error("A captured payment cannot regress to provider processing");
    }
    assertPaymentOrderBinding(order, payment, options.event);
    assertLiveModeMatches(payment, options.event);

    db.prepare(
      `INSERT INTO shop_payment_events (
        payment_id, order_id, provider, provider_event_id, event_type, signature_valid,
        processed, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    ).run(
      payment.id,
      options.orderId,
      options.event.provider,
      options.event.providerEventId,
      options.event.type,
      options.event.rawPayloadJson,
    );

    // Revalidate/reacquire finite stock while the payment is still only in
    // processing. If a rare race already made reacquisition impossible, still
    // record the processing truth and quarantine the eventual capture for
    // manual resolution rather than dropping the webhook evidence.
    db.exec("SAVEPOINT processing_stock_revalidation");
    let stockReacquisitionError: string | null = null;
    try {
      ensureOrderPaymentStockHolds(db, options.orderId);
      db.exec("RELEASE SAVEPOINT processing_stock_revalidation");
    } catch (error) {
      db.exec("ROLLBACK TO SAVEPOINT processing_stock_revalidation");
      db.exec("RELEASE SAVEPOINT processing_stock_revalidation");
      stockReacquisitionError = error instanceof Error ? error.message : "finite stock could not be revalidated";
    }
    db.prepare(
      `UPDATE shop_payments SET status = 'created', reconciliation_state = 'provider_processing',
       provider_payment_id = ?, raw_payload_json = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(options.event.providerPaymentId, options.event.rawPayloadJson, payment.id);
    if (stockReacquisitionError) {
      insertManualPaymentReview(
        db,
        options.orderId,
        payment.id,
        "late_capture",
        `The provider reports this payment as processing, but finite supplier stock could not be revalidated before capture: ${stockReacquisitionError}`,
      );
    }
    db.prepare(
      `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
       VALUES (?, 'awaiting_payment', 'Payment is processing at the provider; stock remains reserved pending a terminal verified outcome', 'payment_provider', NULL)`,
    ).run(options.orderId);
    db.exec("COMMIT");
    return { replay: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Applies an already signature-verified provider event exactly once. Browser
 * return URLs must never call this; only webhook/IPN verification plus
 * server-to-server retrieval should produce a VerifiedPaymentEvent.
 */
export function recordVerifiedPaidEvent(options: {
  orderId: number;
  event: VerifiedPaymentEvent;
  db?: DatabaseSync;
}): { replay: boolean } {
  const db = options.db ?? getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existingEvent = db
      .prepare("SELECT id FROM shop_payment_events WHERE provider = ? AND provider_event_id = ?")
      .get(options.event.provider, options.event.providerEventId) as { id: number } | undefined;
    if (existingEvent) {
      db.exec("COMMIT");
      return { replay: true };
    }

    const order = db
      .prepare("SELECT id, order_number, total_minor, currency, status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as
      | { id: number; order_number: string; total_minor: number; currency: string; status: string; payment_status: string }
      | undefined;
    if (!order) throw new Error("Order not found for verified payment");
    if (["cancelled", "refunded"].includes(order.status)) {
      throw new Error("Verified payment cannot be applied to a cancelled or refunded order without manual reconciliation");
    }
    if (order.total_minor !== options.event.amountMinor || order.currency !== options.event.currency) {
      throw new Error("Verified payment amount or currency does not match the order");
    }

    const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
    if (!payment) throw new Error("Payment attempt matching the verified provider checkout/payment id was not found");
    if (payment.provider !== options.event.provider) throw new Error("Payment provider mismatch");
    if (payment.amount_minor !== options.event.amountMinor || payment.currency !== options.event.currency) {
      throw new Error("Payment attempt amount or currency mismatch");
    }
    assertPaymentOrderBinding(order, payment, options.event);
    assertLiveModeMatches(payment, options.event);

    db.prepare(
      `INSERT INTO shop_payment_events (
        payment_id, order_id, provider, provider_event_id, event_type, signature_valid,
        processed, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    ).run(
      payment.id,
      options.orderId,
      options.event.provider,
      options.event.providerEventId,
      options.event.type,
      options.event.rawPayloadJson,
    );

    const alreadyCapturedAttempts = db
      .prepare(
        `SELECT id, provider_payment_id FROM shop_payments
         WHERE order_id = ? AND status IN ('paid','partially_refunded','refunded')`,
      )
      .all(options.orderId) as Array<{ id: number; provider_payment_id: string | null }>;
    const capturedElsewhere = alreadyCapturedAttempts.some((attempt) => attempt.id !== payment.id);
    const sameCaptureReplay = alreadyCapturedAttempts.some((attempt) =>
      attempt.id === payment.id && (!attempt.provider_payment_id || attempt.provider_payment_id === options.event.providerPaymentId),
    );
    const duplicateCapture = capturedElsewhere || (
      ["paid", "partially_refunded"].includes(order.payment_status) &&
      !sameCaptureReplay &&
      !["paid", "partially_refunded", "refunded"].includes(payment.status)
    );

    if (duplicateCapture) {
      // Real money may have been captured by a late/replacement hosted checkout,
      // but treating it as a normal first payment would double-charge the
      // customer and trigger fulfillment. Quarantine the exact attempt/event for
      // mandatory manual provider reconciliation before any order-state or email
      // side effects occur.
      db.prepare(
        `UPDATE shop_payments SET reconciliation_state = 'duplicate_capture_review',
         provider_payment_id = ?, raw_payload_json = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(options.event.providerPaymentId, options.event.rawPayloadJson, payment.id);
      insertManualPaymentReview(
        db,
        options.orderId,
        payment.id,
        "duplicate_capture",
        "A verified capture arrived for an order that already has a captured payment attempt. Refund/void/chargeback handling must be reconciled manually before fulfillment.",
      );
      db.exec("COMMIT");
      return { replay: false };
    }

    let stockRevalidationError: string | null = null;
    if (!sameCaptureReplay) {
      // A provider capture can arrive after the hosted-checkout expiry grace,
      // especially in rare card processing edge cases. Before locally accepting
      // the capture as fulfillable revenue, atomically prove that the original
      // immutable finite-stock reservations are still active or can be
      // re-acquired from their original supply rows. Do not merely trust the
      // provider's paid state.
      db.exec("SAVEPOINT capture_stock_revalidation");
      try {
        ensureOrderPaymentStockHolds(db, options.orderId);
        db.exec("RELEASE SAVEPOINT capture_stock_revalidation");
      } catch (error) {
        db.exec("ROLLBACK TO SAVEPOINT capture_stock_revalidation");
        db.exec("RELEASE SAVEPOINT capture_stock_revalidation");
        stockRevalidationError = error instanceof Error ? error.message : "finite supplier stock could not be revalidated";
      }
      db.prepare(
        `UPDATE shop_payments SET status = 'paid', provider_payment_id = ?, raw_payload_json = ?,
         reconciliation_state = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(
        options.event.providerPaymentId,
        options.event.rawPayloadJson,
        stockRevalidationError ? "late_capture_stock_review" : null,
        payment.id,
      );
      if (stockRevalidationError) {
        insertManualPaymentReview(
          db,
          options.orderId,
          payment.id,
          "late_capture",
          `Provider-verified money was captured, but finite supplier stock could not be atomically revalidated or re-acquired: ${stockRevalidationError}. Fulfillment is quarantined pending manual reconciliation/refund or supplier substitution.`,
        );
      } else {
        // A processing-phase stock warning is not permanent evidence of
        // overselling. If terminal capture revalidation atomically succeeds,
        // the exact holds are secured and no manual quarantine needs to keep
        // blocking fulfillment.
        db.prepare(
          `UPDATE shop_payment_manual_reviews
           SET status = 'resolved', resolution_notes = ?, resolved_at = datetime('now')
           WHERE payment_id = ? AND review_type = 'late_capture' AND status IN ('pending','in_review')`,
        ).run(
          "Terminal capture revalidation atomically secured the original finite-stock reservations.",
          payment.id,
        );
      }
    }

    if (order.payment_status !== "paid" && !sameCaptureReplay) {
      db.prepare(
        `UPDATE shop_orders SET payment_status = 'paid', status = 'paid', paid_at = datetime('now'),
         updated_at = datetime('now') WHERE id = ?`,
      ).run(options.orderId);
      const statusEventResult = db
        .prepare(
          `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
           VALUES (?, 'paid', ?, 'payment_provider', NULL)`,
        )
        .run(
          options.orderId,
          stockRevalidationError
            ? "Payment verified by provider, but fulfillment is quarantined because finite supplier stock requires manual reconciliation"
            : "Payment verified by provider webhook and server reconciliation",
        );
      queueOrderStatusUpdateForOrder({
        db,
        orderId: options.orderId,
        status: "paid",
        note: stockRevalidationError
          ? "Your payment has been verified. Our operations team is reviewing stock allocation for this order and will contact you if action is needed."
          : "Your payment has been verified by the payment provider.",
        eventId: statusEventResult.lastInsertRowid,
      });
    }

    db.exec("COMMIT");
    return { replay: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Applies an already signature-verified refund event exactly once. This is the
 * only path that may move an order to refunded; administrators cannot do so manually.
 * Partial refunds update payment accounting state without falsely pretending the
 * entire order is refunded.
 */
export function recordVerifiedRefundEvent(options: {
  orderId: number;
  event: VerifiedPaymentEvent;
  /** Terminal successful refund object's provider-confirmed cumulative refunded total. */
  providerCumulativeRefundedMinor: number;
  db?: DatabaseSync;
}): { replay: boolean; refundState: "refunded" | "partially_refunded" } {
  const db = options.db ?? getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existingEvent = db
      .prepare("SELECT id FROM shop_payment_events WHERE provider = ? AND provider_event_id = ?")
      .get(options.event.provider, options.event.providerEventId) as { id: number } | undefined;
    if (existingEvent) {
      db.exec("COMMIT");
      const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
      return {
        replay: true,
        refundState: payment?.status === "partially_refunded" ? "partially_refunded" : "refunded",
      };
    }

    const order = db
      .prepare("SELECT id, order_number, total_minor, currency, status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as
      | { id: number; order_number: string; total_minor: number; currency: string; status: string; payment_status: string }
      | undefined;
    if (!order) throw new Error("Order not found for verified refund");
    if (order.currency !== options.event.currency) throw new Error("Verified refund currency does not match the order");
    if (options.event.amountMinor <= 0 || options.event.amountMinor > order.total_minor) {
      throw new Error("Verified refund amount is outside the order total");
    }
    if (
      !Number.isSafeInteger(options.providerCumulativeRefundedMinor) ||
      options.providerCumulativeRefundedMinor < options.event.amountMinor ||
      options.providerCumulativeRefundedMinor > order.total_minor
    ) {
      throw new Error("Provider-confirmed cumulative refund amount is outside the order total");
    }

    const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
    if (!payment) throw new Error("Payment attempt matching the verified provider checkout/payment id was not found");
    if (payment.provider !== options.event.provider) throw new Error("Payment provider mismatch");
    if (payment.currency !== options.event.currency) throw new Error("Refund currency mismatch");
    const quarantinedDuplicate = payment.reconciliation_state === "duplicate_capture_review";
    if (!quarantinedDuplicate && !["paid", "partially_refunded"].includes(payment.status)) {
      throw new Error("Only a verified paid payment can be refunded");
    }
    assertPaymentOrderBinding(order, payment, options.event);
    assertLiveModeMatches(payment, options.event);

    db.prepare(
      `INSERT INTO shop_payment_events (
        payment_id, order_id, provider, provider_event_id, event_type, signature_valid,
        processed, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    ).run(
      payment.id,
      options.orderId,
      options.event.provider,
      options.event.providerEventId,
      options.event.type,
      options.event.rawPayloadJson,
    );

    if (quarantinedDuplicate) {
      // Refunding the duplicate capture must not refund/cancel the order itself:
      // the first capture still legitimately covers that order. Provider-verified
      // full elimination of the duplicate is the automatic reconciliation signal;
      // partial duplicate refunds keep the review pending.
      if (options.providerCumulativeRefundedMinor > payment.amount_minor) {
        throw new Error("Cumulative verified refunds exceed the duplicate capture amount");
      }
      const duplicateFullyRefunded = options.providerCumulativeRefundedMinor === payment.amount_minor;
      const duplicateState = duplicateFullyRefunded ? "refunded" : "partially_refunded";
      db.prepare(
        `UPDATE shop_payments SET status = ?, refunded_minor = ?, reconciliation_state = ?,
         raw_payload_json = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(
        duplicateState,
        options.providerCumulativeRefundedMinor,
        duplicateFullyRefunded ? "duplicate_capture_refunded" : "duplicate_capture_review",
        options.event.rawPayloadJson,
        payment.id,
      );
      if (duplicateFullyRefunded) {
        db.prepare(
          `UPDATE shop_payment_manual_reviews
           SET status = 'resolved', resolution_notes = ?, resolved_at = datetime('now')
           WHERE payment_id = ? AND review_type = 'duplicate_capture' AND status IN ('pending','in_review')`,
        ).run(
          "Provider-verified full refund of the duplicate capture reconciled the duplicate payment before fulfillment.",
          payment.id,
        );
      }
      db.exec("COMMIT");
      return { replay: false, refundState: duplicateState };
    }

    // The provider's server-to-server cumulative refund total is authoritative;
    // webhook event amounts are never merely added because pending/failed events
    // and out-of-order delivery would corrupt accounting. A cumulative total
    // lower than local state is contradictory and must be manually investigated.
    if (options.providerCumulativeRefundedMinor < payment.refunded_minor) {
      throw new Error("Provider-confirmed cumulative refund total decreased; manual reconciliation required");
    }
    const cumulativeRefundedMinor = options.providerCumulativeRefundedMinor;
    if (cumulativeRefundedMinor > payment.amount_minor) {
      throw new Error("Cumulative verified refunds exceed the captured payment amount");
    }
    const fullRefund = cumulativeRefundedMinor === payment.amount_minor;
    const refundState = fullRefund ? "refunded" : "partially_refunded";
    db.prepare(
      `UPDATE shop_payments SET status = ?, refunded_minor = ?, provider_payment_id = COALESCE(?, provider_payment_id),
       raw_payload_json = ?, updated_at = datetime('now') WHERE id = ?`,
    ).run(refundState, cumulativeRefundedMinor, options.event.providerPaymentId, options.event.rawPayloadJson, payment.id);

    if (fullRefund) {
      db.prepare(
        `UPDATE shop_orders SET payment_status = 'refunded', status = 'refunded', updated_at = datetime('now') WHERE id = ?`,
      ).run(options.orderId);
      // A fully refunded pre-fulfillment order must not keep finite supplier
      // stock captive. The release helper deliberately skips any item whose
      // supplier purchase has already advanced beyond not_purchased.
      releaseOrderStockReservations(db, options.orderId);
      db.prepare(
        `UPDATE shop_payment_manual_reviews
         SET status = 'resolved', resolution_notes = ?, resolved_at = datetime('now')
         WHERE payment_id = ? AND review_type = 'late_capture' AND status IN ('pending','in_review')`,
      ).run(
        "Provider-verified full refund resolved the late-capture stock quarantine because fulfillment is no longer permitted.",
        payment.id,
      );
      const statusEventResult = db
        .prepare(
          `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
           VALUES (?, 'refunded', 'Refund verified by payment provider reconciliation', 'payment_provider', NULL)`,
        )
        .run(options.orderId);
      queueOrderStatusUpdateForOrder({
        db,
        orderId: options.orderId,
        status: "refunded",
        note: "Your refund has been verified by the payment provider.",
        eventId: statusEventResult.lastInsertRowid,
      });
    } else {
      db.prepare(
        `UPDATE shop_orders SET payment_status = 'partially_refunded', updated_at = datetime('now') WHERE id = ?`,
      ).run(options.orderId);
      queueOrderStatusUpdateForOrder({
        db,
        orderId: options.orderId,
        status: "partially refunded",
        note: "A partial refund has been verified by the payment provider.",
        eventId: `refund-${options.event.providerEventId}`,
      });
    }

    db.exec("COMMIT");
    return { replay: false, refundState };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Applies a signature-verified and server-retrieved terminal hosted-checkout
 * event (expired/cancelled/failed). This never marks an order paid; it closes
 * only the matching unpaid attempt so the customer can safely create a new one.
 */
export function recordVerifiedCheckoutTerminalEvent(options: {
  orderId: number;
  event: VerifiedPaymentEvent;
  terminalStatus: "expired" | "cancelled" | "failed";
  db?: DatabaseSync;
}): { replay: boolean } {
  const db = options.db ?? getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existingEvent = db
      .prepare("SELECT id FROM shop_payment_events WHERE provider = ? AND provider_event_id = ?")
      .get(options.event.provider, options.event.providerEventId) as { id: number } | undefined;
    if (existingEvent) {
      db.exec("COMMIT");
      return { replay: true };
    }
    const order = db
      .prepare("SELECT id, order_number, total_minor, currency, status, payment_status FROM shop_orders WHERE id = ?")
      .get(options.orderId) as
      | { id: number; order_number: string; total_minor: number; currency: string; status: string; payment_status: string }
      | undefined;
    if (!order) throw new Error("Order not found for terminal checkout event");
    if (!["pending", "awaiting_payment"].includes(order.status)) {
      throw new Error("Terminal checkout event does not belong to a payable order state");
    }
    if (!["unpaid", "pending", "failed", "expired"].includes(order.payment_status)) {
      throw new Error("Terminal checkout event cannot alter a captured/refunded payment state");
    }
    if (order.total_minor !== options.event.amountMinor || order.currency !== options.event.currency) {
      throw new Error("Terminal checkout amount or currency does not match the order");
    }
    const payment = paymentForVerifiedEvent(db, options.orderId, options.event);
    if (!payment) throw new Error("Payment attempt matching the terminal provider checkout was not found");
    if (payment.provider !== options.event.provider) throw new Error("Payment provider mismatch");
    assertPaymentOrderBinding(order, payment, options.event);
    assertLiveModeMatches(payment, options.event);
    if (!["created", "pending", "failed", "expired", "cancelled"].includes(payment.status)) {
      throw new Error("Captured/refunded payment attempts cannot be terminally expired by a checkout event");
    }
    if (payment.reconciliation_state === "provider_processing" && options.terminalStatus !== "failed") {
      // Checkout/session expiry is not necessarily a terminal payment outcome
      // once the provider has explicitly entered processing. Treating it as
      // terminal here would release finite stock while real money movement can
      // still complete. Only a payment-failure outcome may close that state.
      throw new Error("Provider payment is still processing; checkout expiry cannot release stock or close the payment attempt");
    }

    // A terminal event can arrive late for an immutable superseded attempt after
    // the customer has already been given a replacement checkout. Such an event
    // must close its own row for audit truth, but must not release stock or
    // downgrade the shared order payment state beneath the replacement/processing
    // attempt that now owns the checkout flow.
    const blockingReplacement = db
      .prepare(
        `SELECT COUNT(*) AS count FROM shop_payments
         WHERE order_id = ? AND id != ? AND (
           (reconciliation_state = 'provider_processing' AND status IN ('created','pending')) OR
           status = 'pending' OR
           (status = 'created' AND provider_checkout_id IS NOT NULL AND (expires_at IS NULL OR expires_at > datetime('now')))
         )`,
      )
      .get(options.orderId, payment.id) as { count: number };
    const supersededByInFlightAttempt = Number(blockingReplacement.count) > 0;

    // Terminal provider state never extends a finite-stock payment hold. The
    // release intentionally happens only after exact binding/processing checks
    // so a non-terminal session event cannot free stock beneath in-flight money.
    if (!supersededByInFlightAttempt) {
      releaseExpiredStockReservations(db);
      releaseOrderStockReservations(db, options.orderId);
    }

    db.prepare(
      `INSERT INTO shop_payment_events (
        payment_id, order_id, provider, provider_event_id, event_type, signature_valid,
        processed, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    ).run(
      payment.id,
      options.orderId,
      options.event.provider,
      options.event.providerEventId,
      options.event.type,
      options.event.rawPayloadJson,
    );
    db.prepare(
      `UPDATE shop_payments SET status = ?, reconciliation_state = NULL, raw_payload_json = ?, updated_at = datetime('now') WHERE id = ?`,
    ).run(options.terminalStatus, options.event.rawPayloadJson, payment.id);
    // shop_orders has no separate cancelled payment-state; cancelled/expired
    // hosted checkout attempts both mean the customer may safely retry payment.
    // A superseded immutable attempt, however, must not overwrite the payment
    // state owned by its replacement checkout.
    if (!supersededByInFlightAttempt) {
      db.prepare(
        `UPDATE shop_orders SET payment_status = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(options.terminalStatus === "failed" ? "failed" : "expired", options.orderId);
      // If the closed row had entered processing, any processing-phase stock
      // warning is moot: no capture occurred and the bounded holds were released.
      db.prepare(
        `UPDATE shop_payment_manual_reviews
         SET status = 'resolved', resolution_notes = ?, resolved_at = datetime('now')
         WHERE payment_id = ? AND review_type = 'late_capture' AND status IN ('pending','in_review')`,
      ).run(
        "Terminal provider failure/expiry ended the processing payment before capture.",
        payment.id,
      );
    }
    db.prepare(
      `INSERT INTO shop_order_status_events (order_id, status, note, actor_type, actor_user_id)
       VALUES (?, 'awaiting_payment', ?, 'payment_provider', NULL)`,
    ).run(
      options.orderId,
      supersededByInFlightAttempt
        ? "A superseded hosted payment attempt reached a terminal provider state; the active replacement checkout/payment state was left unchanged"
        : options.terminalStatus === "failed"
          ? "Hosted payment attempt failed; the order remains unpaid and may be retried"
          : "Hosted payment checkout expired or was cancelled before capture; the order remains unpaid and may be retried",
    );
    db.exec("COMMIT");
    return { replay: false };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

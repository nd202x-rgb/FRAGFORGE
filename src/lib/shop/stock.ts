import "server-only";

import type { DatabaseSync } from "node:sqlite";

/** Bounded lifetime for an unpaid finite-stock payment hold. */
export const PAYMENT_STOCK_HOLD = "+24 hours";

/**
 * SQL for stock actively locked by reservations. Paid captures continue to lock
 * stock until manual supplier purchase consumes the reservation even if the
 * original unpaid checkout expiry passes; unpaid holds stop counting at expiry.
 */
export function activeReservedQuantitySql(supplyIdExpression: string): string {
  return `SELECT SUM(r.quantity)
    FROM shop_stock_reservations r
    JOIN shop_order_items reservation_item ON reservation_item.id = r.order_item_id
    JOIN shop_orders reservation_order ON reservation_order.id = reservation_item.order_id
    WHERE r.supply_id = ${supplyIdExpression}
      AND r.status = 'active'
      AND (
        r.expires_at > datetime('now')
        OR reservation_order.payment_status IN ('paid','partially_refunded')
        OR EXISTS (
          SELECT 1 FROM shop_payments processing_payment
          WHERE processing_payment.order_id = reservation_order.id
            AND processing_payment.reconciliation_state = 'provider_processing'
            AND processing_payment.status IN ('created','pending')
        )
      )`;
}

/** Releases unpaid holds whose bounded payment lifetime has expired. */
export function releaseExpiredStockReservations(db: DatabaseSync): number {
  const result = db.prepare(
    `UPDATE shop_stock_reservations
     SET status = 'released', released_at = datetime('now')
     WHERE status = 'active' AND expires_at <= datetime('now')
       AND EXISTS (
         SELECT 1 FROM shop_order_items i
         JOIN shop_orders o ON o.id = i.order_id
         WHERE i.id = shop_stock_reservations.order_item_id
           AND o.status IN ('pending','awaiting_payment')
           AND o.payment_status IN ('unpaid','pending','failed','expired')
           AND NOT EXISTS (
             SELECT 1 FROM shop_payments processing_payment
             WHERE processing_payment.order_id = o.id
               AND processing_payment.reconciliation_state = 'provider_processing'
               AND processing_payment.status IN ('created','pending')
           )
       )`,
  ).run();
  return Number(result.changes);
}

/**
 * Converts one reservation into actual supplier-stock consumption when the
 * administrator records the corresponding manual supplier purchase.
 */
export function consumeStockReservationForSupplierPurchase(db: DatabaseSync, orderItemId: number): void {
  const reservation = db
    .prepare(
      `SELECT id, supply_id AS supplyId, quantity
       FROM shop_stock_reservations WHERE order_item_id = ? AND status = 'active'`,
    )
    .get(orderItemId) as { id: number; supplyId: number; quantity: number } | undefined;
  if (!reservation) return;
  db.prepare(
    `UPDATE shop_product_supply
     SET stock_quantity = CASE WHEN stock_quantity IS NULL THEN NULL ELSE stock_quantity - ? END,
         updated_at = datetime('now')
     WHERE id = ?`,
  ).run(reservation.quantity, reservation.supplyId);
  db.prepare(
    `UPDATE shop_stock_reservations SET status = 'consumed', consumed_at = datetime('now') WHERE id = ?`,
  ).run(reservation.id);
}

/** Releases unresolved active stock reservations for a whole cancelled order or explicitly cancelled items. */
export function releaseOrderStockReservations(db: DatabaseSync, orderId: number, orderItemIds?: number[]): number {
  const filter = orderItemIds && orderItemIds.length > 0
    ? ` AND r.order_item_id IN (${orderItemIds.map(() => "?").join(",")})`
    : "";
  const params = orderItemIds && orderItemIds.length > 0 ? [orderId, ...orderItemIds] : [orderId];
  const rows = db
    .prepare(
      `SELECT r.id
       FROM shop_stock_reservations r
       JOIN shop_order_items i ON i.id = r.order_item_id
       WHERE i.order_id = ?${filter}
         AND r.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM shop_supplier_orders so
           WHERE so.order_item_id = r.order_item_id AND so.status IN ('purchased','shipped_by_supplier','delivered')
         )`,
    )
    .all(...params) as Array<{ id: number }>;
  const release = db.prepare(
    `UPDATE shop_stock_reservations SET status = 'released', released_at = datetime('now')
     WHERE id = ? AND status = 'active'`,
  );
  let released = 0;
  for (const row of rows) released += Number(release.run(row.id).changes);
  return released;
}

/**
 * Re-acquires finite stock before a replacement hosted checkout is published.
 * This function must run inside the caller's BEGIN IMMEDIATE transaction. The
 * original supply linkage is immutable in the reservation row, so a retry can
 * never silently switch to a different supplier or variant.
 */
export function ensureOrderPaymentStockHolds(db: DatabaseSync, orderId: number): void {
  releaseExpiredStockReservations(db);
  const rows = db
    .prepare(
      `SELECT i.id AS orderItemId, i.quantity, i.product_title AS title,
              r.id AS reservationId, r.supply_id AS supplyId, r.status, r.expires_at AS expiresAt
       FROM shop_order_items i
       LEFT JOIN shop_stock_reservations r ON r.order_item_id = i.id
       WHERE i.order_id = ?`,
    )
    .all(orderId) as Array<{
    orderItemId: number;
    quantity: number;
    title: string;
    reservationId: number | null;
    supplyId: number | null;
    status: string | null;
    expiresAt: string | null;
  }>;
  const processingCapture = db
    .prepare(
      `SELECT COUNT(*) AS count FROM shop_payments
       WHERE order_id = ? AND reconciliation_state = 'provider_processing' AND status IN ('created','pending')`,
    )
    .get(orderId) as { count: number };
  const processingOwnHoldCounted = Number(processingCapture.count) > 0;
  const stockQuery = db.prepare(
    `SELECT stock_quantity - COALESCE((${activeReservedQuantitySql("shop_product_supply.id")}), 0) AS stockQuantity
     FROM shop_product_supply WHERE id = ?`,
  );
  for (const row of rows) {
    if (!row.reservationId || !row.supplyId) continue; // legacy/infinite-stock rows have no finite hold to renew
    if (row.status === "consumed") throw new Error(`Stock for ${row.title} has already been purchased from the supplier`);
    const activeUnexpired = row.status === "active" && row.expiresAt && row.expiresAt > new Date().toISOString().slice(0, 19).replace("T", " ");
    if (activeUnexpired) continue;
    const supplyStock = stockQuery.get(row.supplyId) as { stockQuantity: number | null } | undefined;
    if (supplyStock?.stockQuantity !== null && supplyStock?.stockQuantity !== undefined) {
      // While a provider reports this payment as processing, the order's own
      // hold is deliberately included in the global reserved quantity even if
      // its original checkout expiry passed. When revalidating that very same
      // reservation, add it back once so the hold is not double-counted;
      // competing customers' holds remain fully subtracted.
      const availableQuantity = supplyStock.stockQuantity +
        (processingOwnHoldCounted && row.status === "active" ? row.quantity : 0);
      if (availableQuantity < row.quantity) {
        throw new Error(`Insufficient verified supplier stock remains for ${row.title}; this unpaid order cannot be retried`);
      }
      const update = db.prepare(
        `UPDATE shop_stock_reservations
         SET status = 'active', quantity = ?, expires_at = datetime('now', ?), released_at = NULL
         WHERE id = ?`,
      ).run(row.quantity, PAYMENT_STOCK_HOLD, row.reservationId);
      if (Number(update.changes) !== 1) throw new Error("Stock reservation could not be safely re-acquired");
    }
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { auditAdminAction } from "@/lib/shop/admin";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { assertCustomerSafeNote } from "@/lib/shop/privacy";
import { releaseOrderStockReservations } from "@/lib/shop/stock";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const schema = z.object({
  resolutionType: z.enum(["continue_fulfillment", "cancel_items"]),
  cancelledItemIds: z.array(z.number().int().positive()).max(200).default([]),
  reason: z.string().min(3).max(500),
  note: z.string().max(2000).default(""),
});

/**
 * Records the explicit administrative decision required before fulfillment may
 * use positive net captured money after a partial refund. This is not a refund
 * mutation and never alters provider accounting; it explains operationally
 * whether fulfillment continues or exact items are cancelled/resolved.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/admin/orders/[id]/refund-resolution">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const orderId = integerPathId(id, "order id");
    const input = schema.parse(await readBoundedJson(request).catch(() => null));
    assertCustomerSafeNote(input.reason, "refund resolution reason");
    assertCustomerSafeNote(input.note, "refund resolution note");
    const db = getDb();
    const order = db
      .prepare("SELECT id, payment_status FROM shop_orders WHERE id = ?")
      .get(orderId) as { id: number; payment_status: string } | undefined;
    if (!order) throw new Error("Order not found");
    if (order.payment_status !== "partially_refunded") {
      throw new Error("Refund resolutions apply only while the order is partially refunded");
    }
    const payment = db
      .prepare(
        `SELECT COALESCE(SUM(refunded_minor), 0) AS refunded_minor
         FROM shop_payments WHERE order_id = ? AND status IN ('paid','partially_refunded')
           AND COALESCE(reconciliation_state, '') NOT LIKE 'duplicate_capture%'`,
      )
      .get(orderId) as { refunded_minor: number };
    const uniqueItemIds = [...new Set(input.cancelledItemIds)];
    if (input.resolutionType === "continue_fulfillment" && uniqueItemIds.length > 0) {
      throw new Error("Continue-fulfillment resolutions cannot also cancel items");
    }
    if (input.resolutionType === "cancel_items" && uniqueItemIds.length === 0) {
      throw new Error("Select at least one order item to cancel/resolve");
    }
    const itemCount = db
      .prepare("SELECT COUNT(*) AS count FROM shop_order_items WHERE order_id = ?")
      .get(orderId) as { count: number };
    if (input.resolutionType === "cancel_items" && uniqueItemIds.length >= Number(itemCount.count)) {
      throw new Error("A positive-net partial refund cannot cancel every order item; reconcile a full provider refund or adjust the resolution");
    }
    for (const itemId of uniqueItemIds) {
      const item = db.prepare("SELECT id FROM shop_order_items WHERE id = ? AND order_id = ?").get(itemId, orderId);
      if (!item) throw new Error("A cancelled/resolved item does not belong to this order");
    }
    db.exec("BEGIN IMMEDIATE");
    let resolutionId: number;
    try {
      const result = db.prepare(
        `INSERT INTO shop_order_refund_resolutions
         (order_id, refunded_minor_covered, resolution_type, cancelled_item_ids_json, reason, note, actor_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        orderId,
        Number(payment.refunded_minor),
        input.resolutionType,
        JSON.stringify(uniqueItemIds),
        input.reason,
        input.note,
        auth.actor.id,
      );
      resolutionId = Number(result.lastInsertRowid);
      if (input.resolutionType === "cancel_items") {
        // Stock reserved for explicitly cancelled items returns to verified
        // availability atomically with the resolution. Rows are deleted as they
        // are released, so editing/replacing the resolution cannot double-add stock.
        releaseOrderStockReservations(db, orderId, uniqueItemIds);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    auditAdminAction({
      actor: auth.actor,
      action: "partial_refund_fulfillment_resolution",
      entityType: "shop_order",
      entityId: orderId,
      details: { resolutionId, resolutionType: input.resolutionType, cancelledItemIds: uniqueItemIds },
    });
    return NextResponse.json({ data: { resolutionId, refundedMinorCovered: Number(payment.refunded_minor) } }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

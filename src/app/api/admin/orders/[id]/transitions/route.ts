import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { auditAdminAction } from "@/lib/shop/admin";
import { sendDueEmails } from "@/lib/shop/email";
import { getAdminOrderDetail } from "@/lib/shop/order-admin";
import { cancelOrderWithPaymentCleanup, transitionOrderStatus } from "@/lib/shop/orders";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const transitionSchema = z.object({
  status: z.enum([
    "pending",
    "awaiting_payment",
    "paid",
    "confirmed",
    "processing",
    "purchased_from_supplier",
    "shipped",
    "delivered",
    "cancelled",
    "refunded",
  ]),
  note: z.string().max(2000).default(""),
});

export async function POST(request: Request, ctx: RouteContext<"/api/admin/orders/[id]/transitions">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = transitionSchema.parse(await readBoundedJson(request).catch(() => null));
    const existing = getAdminOrderDetail(id, auth.actor);
    if (!existing) throw new Error("Order not found");
    if (body.status === "cancelled") {
      await cancelOrderWithPaymentCleanup({ orderId: existing.orderId, note: body.note, actor: auth.actor });
    } else {
      transitionOrderStatus({ orderId: existing.orderId, status: body.status, note: body.note, actor: auth.actor });
    }
    auditAdminAction({
      actor: auth.actor,
      action: "order_status_transition",
      entityType: "shop_order",
      entityId: existing.orderId,
      details: { status: body.status, note: body.note },
    });
    const emailDelivery = await sendDueEmails(6);
    return NextResponse.json({ data: { orderId: existing.orderId, status: body.status, completed: true, emailDelivery } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

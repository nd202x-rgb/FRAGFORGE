import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { auditAdminAction } from "@/lib/shop/admin";
import { initiateProviderRefundForOrder } from "@/lib/shop/payments/refund";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  amountMinor: z.number().int().positive().optional(),
  reason: z.string().max(500).default(""),
});

export async function POST(request: Request, ctx: RouteContext<"/api/admin/orders/[id]/refund">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const orderId = integerPathId(id, "order id");
    const input = bodySchema.parse(await readBoundedJson(request).catch(() => ({})));
    const result = await initiateProviderRefundForOrder({ orderId, input });
    auditAdminAction({
      actor: auth.actor,
      action: "payment_refund_initiated",
      entityType: "shop_order",
      entityId: orderId,
      details: { refundId: result.refundId, providerStatus: result.providerStatus, amountMinor: input.amountMinor ?? "full_remaining", reason: input.reason },
    });
    return NextResponse.json({ data: result }, { status: 202 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

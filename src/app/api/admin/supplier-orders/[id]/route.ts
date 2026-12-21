import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { updateSupplierOrderFulfillment } from "@/lib/shop/order-admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  supplierOrderNumber: z.string().max(160).optional(),
  trackingNumber: z.string().max(160).optional(),
  carrier: z.string().max(120).optional(),
  status: z
    .enum(["not_purchased", "approved_for_purchase", "purchased", "shipped_by_supplier", "delivered", "cancelled", "problem"])
    .optional(),
  notes: z.string().max(2000).optional(),
  adminApproved: z.boolean().optional(),
});

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/supplier-orders/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const supplierOrderId = integerPathId(id, "supplier order id");
    const body = patchSchema.parse(await readBoundedJson(request).catch(() => null));
    updateSupplierOrderFulfillment({ ...body, supplierOrderId }, auth.actor);
    return NextResponse.json({ data: { supplierOrderId, completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

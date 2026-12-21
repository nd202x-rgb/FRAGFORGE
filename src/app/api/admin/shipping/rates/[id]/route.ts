import { NextResponse } from "next/server";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { updateShippingRate } from "@/lib/shop/shipping";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** Updates/deactivates a customer shipping rate. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/shipping/rates/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const rateId = integerPathId(id, "shipping rate id");
    updateShippingRate(rateId, await readBoundedJson(req).catch(() => null), auth.actor);
    auditAdminAction({ actor: auth.actor, action: "shipping_rate_update", entityType: "shop_shipping_rate", entityId: rateId });
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

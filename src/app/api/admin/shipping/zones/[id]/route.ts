import { NextResponse } from "next/server";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { updateShippingZone } from "@/lib/shop/shipping";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** Updates/deactivates a customer shipping zone and its country membership. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/shipping/zones/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const zoneId = integerPathId(id, "shipping zone id");
    updateShippingZone(zoneId, await readBoundedJson(req).catch(() => null), auth.actor);
    auditAdminAction({ actor: auth.actor, action: "shipping_zone_update", entityType: "shop_shipping_zone", entityId: zoneId });
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

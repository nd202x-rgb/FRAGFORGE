import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listShippingZonesAdmin } from "@/lib/shop/dashboard";
import { createShippingZone } from "@/lib/shop/shipping";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listShippingZonesAdmin(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = await readBoundedJson(req).catch(() => null);
    const id = createShippingZone(body, auth.actor);
    auditAdminAction({ actor: auth.actor, action: "shipping_zone_create", entityType: "shop_shipping_zone", entityId: id });
    return NextResponse.json({ data: { id } }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

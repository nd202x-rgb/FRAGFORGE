import { NextResponse } from "next/server";
import { getSupplyRecord, listSupplyDestinations, updateSupplyRecord } from "@/lib/shop/suppliers";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: RouteContext<"/api/admin/supply/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const supplyId = integerPathId(id, "supply id");
    const record = getSupplyRecord(supplyId, auth.actor);
    if (!record) return NextResponse.json({ error: "Supply record not found" }, { status: 404 });
    return NextResponse.json({ data: { ...record, destinations: listSupplyDestinations(supplyId, auth.actor) } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/supply/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const record = updateSupplyRecord(integerPathId(id, "supply id"), await readBoundedJson(req).catch(() => null), auth.actor);
    return NextResponse.json({ data: record });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

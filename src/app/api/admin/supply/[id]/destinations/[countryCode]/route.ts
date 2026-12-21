import { NextResponse } from "next/server";
import { deleteSupplyDestination, upsertSupplyDestination } from "@/lib/shop/suppliers";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  ctx: RouteContext<"/api/admin/supply/[id]/destinations/[countryCode]">,
) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id, countryCode } = await ctx.params;
    const body = (await readBoundedJson(req).catch(() => ({}))) as Record<string, unknown>;
    const destination = upsertSupplyDestination(
      integerPathId(id, "supply id"),
      { ...body, countryCode: countryCode.toUpperCase() },
      auth.actor,
    );
    return NextResponse.json({ data: destination });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(
  _req: Request,
  ctx: RouteContext<"/api/admin/supply/[id]/destinations/[countryCode]">,
) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id, countryCode } = await ctx.params;
    deleteSupplyDestination(integerPathId(id, "supply id"), countryCode.toUpperCase(), auth.actor);
    return NextResponse.json({ data: { deleted: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

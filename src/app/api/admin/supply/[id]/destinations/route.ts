import { NextResponse } from "next/server";
import { listSupplyDestinations, upsertSupplyDestination } from "@/lib/shop/suppliers";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: RouteContext<"/api/admin/supply/[id]/destinations">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    return NextResponse.json({ data: listSupplyDestinations(integerPathId(id, "supply id"), auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request, ctx: RouteContext<"/api/admin/supply/[id]/destinations">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const destination = upsertSupplyDestination(
      integerPathId(id, "supply id"),
      await readBoundedJson(req).catch(() => null),
      auth.actor,
    );
    return NextResponse.json({ data: destination }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

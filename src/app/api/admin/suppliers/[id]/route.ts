import { NextResponse } from "next/server";
import { updateSupplier } from "@/lib/shop/suppliers";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/suppliers/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const supplier = updateSupplier(integerPathId(id, "supplier id"), await readBoundedJson(req).catch(() => null), auth.actor);
    return NextResponse.json({ data: supplier });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

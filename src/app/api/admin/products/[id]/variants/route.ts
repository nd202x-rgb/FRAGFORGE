import { NextResponse } from "next/server";
import { upsertProductVariant } from "@/lib/shop/dashboard";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** PRIVATE admin variant correction endpoint; never accepts placeholder variants. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/products/[id]/variants">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = await readBoundedJson(req).catch(() => null);
    const result = upsertProductVariant(auth.actor, integerPathId(id, "product id"), body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

import { NextResponse } from "next/server";
import { upsertProductSpecification } from "@/lib/shop/dashboard";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** PRIVATE admin specification correction endpoint. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/products/[id]/specifications">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = await readBoundedJson(req).catch(() => null);
    const result = upsertProductSpecification(auth.actor, integerPathId(id, "product id"), body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

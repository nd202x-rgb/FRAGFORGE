import { NextResponse } from "next/server";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { addProductImage } from "@/lib/shop/dashboard";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: RouteContext<"/api/admin/products/[id]/images">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = await readBoundedJson(req).catch(() => null);
    const imageId = addProductImage(auth.actor, integerPathId(id, "product id"), body);
    return NextResponse.json({ data: { id: imageId } }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

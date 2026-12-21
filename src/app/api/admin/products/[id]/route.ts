import { NextResponse } from "next/server";
import { deleteProduct, getAdminProduct } from "@/lib/shop/catalog";
import { updateProductDetails } from "@/lib/shop/dashboard";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** PRIVATE admin product projection containing supplier economics; admin authorization is mandatory. */
export async function GET(_req: Request, ctx: RouteContext<"/api/admin/products/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const product = getAdminProduct(integerPathId(id, "product id"), auth.actor);
    if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
    return NextResponse.json({ data: product });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Admin edit of public catalog fields; scale/manufacturer stay blank when unverified. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/products/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = await readBoundedJson(req).catch(() => null);
    updateProductDetails(auth.actor, integerPathId(id, "product id"), body);
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Permanently delete a product while preserving immutable historical order item snapshots. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/products/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    deleteProduct(integerPathId(id, "product id"), auth.actor);
    return NextResponse.json({ data: { deleted: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

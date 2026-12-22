import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { deleteProductImage, updateProductImageRights } from "@/lib/shop/dashboard";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/images/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = z
      .object({
        rightsStatus: z.enum(["unverified", "approved", "licensed", "supplier_provided", "owned", "rejected"]),
      })
      .parse(await readBoundedJson(req).catch(() => null));
    updateProductImageRights(auth.actor, integerPathId(id, "image id"), body.rightsStatus);
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/images/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    deleteProductImage(auth.actor, integerPathId(id, "image id"));
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

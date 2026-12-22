import { NextResponse } from "next/server";
import { z } from "zod";
import { transitionProductStatus } from "@/lib/shop/catalog";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const transitionSchema = z.object({
  action: z.enum([
    "approved",
    "rejected",
    "published",
    "unpublished",
    "rights_verified",
    "rights_rejected",
    "authenticity_verified",
    "authenticity_rejected",
  ]),
  note: z.string().max(2000).default(""),
});

export async function POST(req: Request, ctx: RouteContext<"/api/admin/products/[id]/transitions">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const productId = integerPathId(id, "product id");
    const body = transitionSchema.parse(await readBoundedJson(req).catch(() => null));
    transitionProductStatus({ productId, action: body.action, note: body.note, actor: auth.actor });
    auditAdminAction({
      actor: auth.actor,
      action: `product_${body.action}`,
      entityType: "shop_product",
      entityId: productId,
      details: { note: body.note },
    });
    return NextResponse.json({ data: { productId, action: body.action, completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

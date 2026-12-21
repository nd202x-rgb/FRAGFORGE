import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { deletePricingRule, setPricingRuleActive } from "@/lib/shop/dashboard";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/pricing/rules/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const body = z.object({ active: z.boolean() }).parse(await readBoundedJson(req).catch(() => null));
    setPricingRuleActive(auth.actor, integerPathId(id, "pricing rule id"), body.active);
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/pricing/rules/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    deletePricingRule(auth.actor, integerPathId(id, "pricing rule id"));
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

import { NextResponse } from "next/server";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { getEncyclopediaArticle } from "@/lib/shop/dashboard";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: RouteContext<"/api/admin/content/articles/[id]">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const article = getEncyclopediaArticle(auth.actor, integerPathId(id, "article id"));
    if (!article) return NextResponse.json({ error: "Article not found" }, { status: 404 });
    return NextResponse.json({ data: article });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

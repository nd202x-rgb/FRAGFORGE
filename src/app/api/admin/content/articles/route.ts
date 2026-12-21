import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listEncyclopediaArticles } from "@/lib/shop/dashboard";
import { upsertEncyclopediaArticle } from "@/lib/shop/content";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listEncyclopediaArticles(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = await readBoundedJson(req).catch(() => null);
    const id = upsertEncyclopediaArticle(body, auth.actor);
    auditAdminAction({ actor: auth.actor, action: "article_upsert", entityType: "encyclopedia_article", entityId: id });
    return NextResponse.json({ data: { id } }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

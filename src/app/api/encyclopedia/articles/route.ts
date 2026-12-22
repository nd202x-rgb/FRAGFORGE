import {
  ENCYCLOPEDIA_SECTIONS,
  encyclopediaCategoryCounts,
  encyclopediaCategoryFromPath,
  listPublishedEncyclopediaArticles,
} from "@/lib/shop/content";
import { communityApiError, communityJson } from "@/lib/shop/community-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const rawCategory = url.searchParams.get("category") ?? "";
    const category = rawCategory ? encyclopediaCategoryFromPath(rawCategory) : null;
    if (rawCategory && !category) throw new Error("Encyclopedia category not found");
    const articles = listPublishedEncyclopediaArticles({ category: category ?? undefined, limit: 100 });
    return communityJson({
      articles,
      counts: encyclopediaCategoryCounts(),
      sections: Object.entries(ENCYCLOPEDIA_SECTIONS).map(([key, section]) => ({ key, ...section })),
    });
  } catch (error) {
    return communityApiError(error);
  }
}

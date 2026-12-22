import {
  encyclopediaCategoryFromPath,
  getPublishedEncyclopediaArticle,
  listPublishedEncyclopediaArticles,
} from "@/lib/shop/content";
import { communityApiError, communityJson } from "@/lib/shop/community-api";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ category: string; slug: string }> },
) {
  try {
    const { category: categoryPath, slug } = await params;
    const category = encyclopediaCategoryFromPath(decodeURIComponent(categoryPath));
    if (!category) throw new Error("Encyclopedia category not found");
    const article = getPublishedEncyclopediaArticle(category, decodeURIComponent(slug));
    if (!article) throw new Error("Encyclopedia article not found or not published");
    return communityJson({
      article,
      relatedArticles: listPublishedEncyclopediaArticles({ category, limit: 6 }).filter((entry) => entry.slug !== article.slug),
    });
  } catch (error) {
    return communityApiError(error);
  }
}

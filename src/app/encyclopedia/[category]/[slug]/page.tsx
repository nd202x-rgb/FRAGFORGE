import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArticleBody } from "@/components/content/ArticleBody";
import { KnowledgeShell } from "@/components/content/KnowledgeShell";
import {
  ENCYCLOPEDIA_SECTIONS,
  encyclopediaCategoryFromPath,
  getPublishedEncyclopediaArticle,
  listPublishedEncyclopediaArticles,
  type EncyclopediaCategory,
} from "@/lib/shop/content";

export const dynamic = "force-dynamic";

const RELATED_SHOP_CATEGORIES: Record<EncyclopediaCategory, Array<{ href: string; label: string }>> = {
  automotive: [
    { href: "/shop/category/diecast-model-cars", label: "Diecast model cars" },
    { href: "/shop/category/miniature-cars", label: "Miniature cars" },
    { href: "/shop/category/hot-wheels", label: "Hot Wheels" },
  ],
  anime: [
    { href: "/shop/category/anime-figures", label: "Anime figures" },
    { href: "/shop/category/anime-merchandise", label: "Anime merchandise" },
    { href: "/shop/category/collectors-accessories", label: "Collectors' accessories" },
  ],
  fictional_universe: [
    { href: "/shop/category/fictional-vehicles", label: "Fictional vehicles" },
    { href: "/shop/category/movie-collectibles", label: "Movie collectibles" },
    { href: "/shop/category/gaming-collectibles", label: "Gaming collectibles" },
  ],
};

async function resolveArticle(props: PageProps<"/encyclopedia/[category]/[slug]">) {
  const { category: categoryPath, slug } = await props.params;
  const category = encyclopediaCategoryFromPath(decodeURIComponent(categoryPath));
  if (!category) return null;
  const article = getPublishedEncyclopediaArticle(category, decodeURIComponent(slug));
  return article ? { category, article, section: ENCYCLOPEDIA_SECTIONS[category] } : null;
}

export async function generateMetadata(props: PageProps<"/encyclopedia/[category]/[slug]">): Promise<Metadata> {
  const resolved = await resolveArticle(props);
  if (!resolved) return {};
  return { title: `${resolved.article.title} · FragForge Collectibles`, description: resolved.article.excerpt.slice(0, 160) };
}

export default async function EncyclopediaArticlePage(props: PageProps<"/encyclopedia/[category]/[slug]">) {
  const resolved = await resolveArticle(props);
  if (!resolved) notFound();
  const { category, article, section } = resolved;
  const related = listPublishedEncyclopediaArticles({ category, limit: 5 }).filter((entry) => entry.slug !== article.slug).slice(0, 4);

  return (
    <KnowledgeShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
          <Link href="/encyclopedia" className="store-muted hover:text-zinc-950">Encyclopedias</Link>
          <span className="text-zinc-400">/</span>
          <Link href={`/encyclopedia/${section.path}`} className="store-muted hover:text-zinc-950">{section.shortLabel}</Link>
          <span className="text-zinc-400">/</span>
          <span className="font-bold text-zinc-950">{article.title}</span>
        </div>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_330px]">
          <article className="store-card p-5 sm:p-8">
            <span className="store-chip">{section.shortLabel}</span>
            <h1 className="store-heading-serif mt-4 max-w-4xl text-4xl font-black leading-tight text-zinc-950 sm:text-5xl">{article.title}</h1>
            {article.excerpt && <p className="store-muted mt-4 max-w-3xl text-base leading-7">{article.excerpt}</p>}
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-b border-zinc-950/10 pb-5 text-xs font-bold text-zinc-500">
              {article.publishedAt && <span>Published {new Date(article.publishedAt).toLocaleDateString()}</span>}
              <span>Original FragForge editorial content</span>
              <span>Facts are educational, not product certification</span>
            </div>
            <div className="mt-6">
              <ArticleBody body={article.body} />
            </div>
          </article>

          <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
            <div className="store-card p-5">
              <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Related shop categories</p>
              <div className="mt-4 grid gap-2">
                {RELATED_SHOP_CATEGORIES[category].map((link) => (
                  <Link key={link.href} href={link.href} className="store-button store-button-secondary justify-between px-4 py-2 text-sm">
                    {link.label}<span>→</span>
                  </Link>
                ))}
              </div>
              <p className="store-muted mt-4 text-xs leading-5">
                Category links open the verified catalogue. Empty categories mean no compliant products have passed review yet.
              </p>
            </div>

            {related.length > 0 && (
              <div className="store-card p-5">
                <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">More in this encyclopedia</p>
                <div className="mt-4 space-y-3">
                  {related.map((entry) => (
                    <Link key={entry.slug} href={`/encyclopedia/${section.path}/${entry.slug}`} className="block rounded-xl border border-zinc-950/10 p-3 hover:border-zinc-950/25">
                      <h2 className="text-sm font-black text-zinc-950">{entry.title}</h2>
                      <p className="store-muted mt-1 line-clamp-2 text-xs leading-5">{entry.excerpt}</p>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="store-card p-5">
              <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Community discussion</p>
              <p className="store-muted mt-3 text-sm leading-6">
                Compare collection-care experience and authenticity checks with other collectors without exposing supplier economics.
              </p>
              <Link href="/community" className="store-button mt-4 w-full">Open collector community</Link>
            </div>
          </aside>
        </div>
      </main>
    </KnowledgeShell>
  );
}

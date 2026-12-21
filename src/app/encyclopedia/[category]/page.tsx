import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KnowledgeShell } from "@/components/content/KnowledgeShell";
import {
  ENCYCLOPEDIA_SECTIONS,
  encyclopediaCategoryFromPath,
  listPublishedEncyclopediaArticles,
} from "@/lib/shop/content";

export const dynamic = "force-dynamic";

async function categoryFromProps(props: PageProps<"/encyclopedia/[category]">) {
  const { category: categoryPath } = await props.params;
  const category = encyclopediaCategoryFromPath(decodeURIComponent(categoryPath));
  return category ? { category, section: ENCYCLOPEDIA_SECTIONS[category] } : null;
}

export async function generateMetadata(props: PageProps<"/encyclopedia/[category]">): Promise<Metadata> {
  const resolved = await categoryFromProps(props);
  if (!resolved) return {};
  return { title: `${resolved.section.label} · FragForge Collectibles`, description: resolved.section.description };
}

export default async function EncyclopediaCategoryPage(props: PageProps<"/encyclopedia/[category]">) {
  const resolved = await categoryFromProps(props);
  if (!resolved) notFound();
  const { category, section } = resolved;
  const articles = listPublishedEncyclopediaArticles({ category, limit: 100 });

  return (
    <KnowledgeShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-7 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Link href="/encyclopedia" className="store-muted hover:text-zinc-950">Encyclopedias</Link>
              <span className="text-zinc-400">/</span>
              <span className="font-bold text-zinc-950">{section.shortLabel}</span>
            </div>
            <h1 className="store-heading-serif mt-3 text-4xl font-black text-zinc-950 sm:text-5xl">{section.label}</h1>
            <p className="store-muted mt-3 max-w-3xl text-sm leading-6">{section.description}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/shop" className="store-button px-4 py-2 text-sm">Shop collectibles</Link>
            <Link href="/community" className="store-button store-button-secondary px-4 py-2 text-sm">Collector community</Link>
          </div>
        </div>

        {articles.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {articles.map((article) => (
              <Link key={article.slug} href={`/encyclopedia/${section.path}/${article.slug}`} className="store-card store-card-hover flex h-full flex-col p-5">
                <span className="store-chip w-fit">{section.shortLabel}</span>
                <h2 className="mt-4 text-2xl font-black tracking-tight text-zinc-950">{article.title}</h2>
                <p className="store-muted mt-3 flex-1 text-sm leading-6">{article.excerpt}</p>
                <div className="mt-5 flex items-center justify-between gap-3 border-t border-zinc-950/10 pt-4 text-xs font-bold text-zinc-500">
                  <span>{article.publishedAt ? new Date(article.publishedAt).toLocaleDateString() : "Recently updated"}</span>
                  <span className="text-zinc-950">Read guide →</span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="store-card p-10 text-center">
            <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">No published entries</p>
            <h2 className="mt-3 text-2xl font-black text-zinc-950">This encyclopedia section is awaiting reviewed content</h2>
            <p className="store-muted mx-auto mt-3 max-w-2xl text-sm leading-6">
              Administrators can create original editorial entries in Commerce admin → Content. No copied supplier or publisher text should be pasted.
            </p>
          </div>
        )}
      </main>
    </KnowledgeShell>
  );
}

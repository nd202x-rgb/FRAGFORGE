import type { Metadata } from "next";
import Link from "next/link";
import { ArticleBody } from "@/components/content/ArticleBody";
import { KnowledgeShell } from "@/components/content/KnowledgeShell";
import {
  ENCYCLOPEDIA_SECTIONS,
  encyclopediaCategoryCounts,
  listPublishedEncyclopediaArticles,
  type EncyclopediaCategory,
} from "@/lib/shop/content";

export const metadata: Metadata = {
  title: "Collector encyclopedias · FragForge Collectibles",
  description: "Automotive, anime and fictional-universe encyclopedias for careful collectors.",
};
export const dynamic = "force-dynamic";

const CATEGORY_ACCENTS: Record<EncyclopediaCategory, string> = {
  automotive: "Diecast scale, casting and authenticity knowledge",
  anime: "Figure types, quality signals and preservation",
  fictional_universe: "Replica context, screen accuracy and licensing awareness",
};

export default function EncyclopediaPage() {
  const counts = encyclopediaCategoryCounts();
  const latest = listPublishedEncyclopediaArticles({ limit: 6 });
  return (
    <KnowledgeShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <section className="grid gap-4 lg:grid-cols-3">
          {(Object.keys(ENCYCLOPEDIA_SECTIONS) as EncyclopediaCategory[]).map((category) => {
            const section = ENCYCLOPEDIA_SECTIONS[category];
            return (
              <Link key={category} href={`/encyclopedia/${section.path}`} className="store-card store-card-hover group p-6">
                <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">{counts[category]} published entries</p>
                <h1 className="store-heading-serif mt-3 text-3xl font-black text-zinc-950">{section.shortLabel}</h1>
                <p className="mt-2 text-sm font-bold text-zinc-700">{CATEGORY_ACCENTS[category]}</p>
                <p className="store-muted mt-3 text-sm leading-6">{section.description}</p>
                <span className="mt-5 inline-flex text-sm font-black text-zinc-950 underline decoration-zinc-300 underline-offset-4 group-hover:decoration-zinc-950">
                  Open encyclopedia →
                </span>
              </Link>
            );
          })}
        </section>

        <section className="mt-10 grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="store-card p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Latest reference entries</p>
                <h2 className="store-heading-serif mt-2 text-3xl font-black text-zinc-950">Recently published</h2>
              </div>
              <Link href="/compare" className="store-button store-button-secondary px-4 py-2 text-sm">Compare products</Link>
            </div>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {latest.map((article) => {
                const section = ENCYCLOPEDIA_SECTIONS[article.category];
                return (
                  <Link
                    key={article.slug}
                    href={`/encyclopedia/${section.path}/${article.slug}`}
                    className="rounded-2xl border border-zinc-950/10 bg-zinc-50/80 p-4 transition-colors hover:border-zinc-950/25 hover:bg-white"
                  >
                    <span className="store-chip">{section.shortLabel}</span>
                    <h3 className="mt-3 text-lg font-black tracking-tight text-zinc-950">{article.title}</h3>
                    <p className="store-muted mt-2 line-clamp-3 text-sm leading-6">{article.excerpt}</p>
                  </Link>
                );
              })}
            </div>
          </div>

          <aside className="store-card h-fit p-6 lg:sticky lg:top-24">
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Collector standards</p>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-zinc-950">Evidence before visibility</h2>
            <div className="mt-4">
              <ArticleBody body={"## Editorial boundaries\nEncyclopedia articles are original educational material. They do not certify marketplace listings, replace licensing evidence or prove that a branded collectible is genuine.\n\n## Store connection\nUse these guides when comparing verified product facts in the catalogue. Supplier economics are never part of public product or comparison data."} />
            </div>
            <div className="mt-5 grid gap-2">
              <Link href="/shop" className="store-button">Browse verified catalogue</Link>
              <Link href="/community" className="store-button store-button-secondary">Join collector community</Link>
            </div>
          </aside>
        </section>
      </main>
    </KnowledgeShell>
  );
}

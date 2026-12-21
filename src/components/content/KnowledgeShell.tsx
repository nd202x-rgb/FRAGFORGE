import Link from "next/link";
import type { ReactNode } from "react";
import { ENCYCLOPEDIA_SECTIONS } from "@/lib/shop/content";

export function KnowledgeShell({ children }: { children: ReactNode }) {
  return (
    <div className="store-shell">
      <section className="border-b border-zinc-950/10 bg-white/78 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.28em] text-zinc-500">FragForge knowledge archive</p>
              <h2 className="store-heading-serif mt-1 text-3xl font-black text-zinc-950 sm:text-4xl">Collector encyclopedias</h2>
              <p className="store-muted mt-2 max-w-3xl text-sm leading-6">
                Original automotive, anime and fictional-universe reference material connected to the verified collectibles catalogue.
                Product facts remain separate from editorial education and unverified claims are never filled in automatically.
              </p>
            </div>
            <nav className="flex flex-wrap gap-2" aria-label="Encyclopedia sections">
              <Link href="/encyclopedia" className="store-button store-button-secondary px-4 py-2 text-sm">All sections</Link>
              {Object.values(ENCYCLOPEDIA_SECTIONS).map((section) => (
                <Link key={section.path} href={`/encyclopedia/${section.path}`} className="store-button store-button-secondary px-4 py-2 text-sm">
                  {section.shortLabel}
                </Link>
              ))}
              <Link href="/shop" className="store-button px-4 py-2 text-sm">Shop collectibles</Link>
            </nav>
          </div>
        </div>
      </section>
      {children}
    </div>
  );
}

import Link from "next/link";
import type { StorefrontProductDTO } from "@/lib/shop/types";
import { ProductCard } from "@/components/shop/ProductCard";

export interface UniverseTile {
  title: string;
  kicker: string;
  copy: string;
  href: string;
  image: string;
  tone: "orange" | "silver" | "cyan" | "red";
}

export function UniverseGrid({ tiles }: { tiles: UniverseTile[] }) {
  return (
    <section className="relative overflow-hidden border-y border-white/10 bg-[#050507] px-4 py-20 sm:px-6">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(255,110,24,0.09),transparent_28%),radial-gradient(circle_at_85%_80%,rgba(255,255,255,0.08),transparent_28%)]" />
      <div className="relative mx-auto max-w-7xl">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.32em] text-orange-400">Choose your universe</p>
            <h2 className="mt-3 text-4xl font-black tracking-[-0.04em] text-white sm:text-5xl">Four atmospheres. One vault.</h2>
          </div>
          <p className="max-w-xl text-sm leading-6 text-zinc-400">
            Each collection has its own lighting, texture and collector context — closer to a futuristic exhibition than a conventional storefront grid.
          </p>
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {tiles.map((tile) => (
            <Link key={tile.title} href={tile.href} className={`universe-card universe-${tile.tone}`}>
              <span className="universe-image-wrap">
                {/* eslint-disable-next-line @next/next/no-img-element -- local collection artwork/photography. */}
                <img src={tile.image} alt="" className="universe-image" loading="lazy" />
              </span>
              <span className="relative z-10 flex min-h-72 flex-col justify-end p-5">
                <span className="text-[10px] font-black uppercase tracking-[0.3em] text-orange-300">{tile.kicker}</span>
                <span className="mt-2 text-2xl font-black tracking-tight text-white">{tile.title}</span>
                <span className="mt-2 text-sm leading-6 text-zinc-300">{tile.copy}</span>
                <span className="mt-4 text-xs font-black uppercase tracking-[0.18em] text-white">Enter universe →</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ProductRail({
  eyebrow,
  title,
  copy,
  products,
  href,
}: {
  eyebrow: string;
  title: string;
  copy: string;
  products: StorefrontProductDTO[];
  href: string;
}) {
  return (
    <section className="bg-[#030304] px-4 py-18 sm:px-6">
      <div className="mx-auto max-w-7xl py-8">
        <div className="mb-7 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.32em] text-orange-400">{eyebrow}</p>
            <h2 className="mt-3 text-3xl font-black tracking-[-0.04em] text-white sm:text-4xl">{title}</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">{copy}</p>
          </div>
          <Link href={href} className="rounded-full border border-white/14 px-5 py-2.5 text-xs font-black uppercase tracking-[0.16em] text-white transition hover:border-orange-400/70 hover:text-orange-200">
            View all
          </Link>
        </div>
        {products.length > 0 ? (
          <div className="showroom-product-rail grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {products.slice(0, 4).map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-white/14 bg-white/[0.03] p-8 text-center">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-zinc-400">Ready for admin-published inventory</p>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-zinc-500">
              This rail fills automatically when products are approved and published from /admin — no source-code edits required.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

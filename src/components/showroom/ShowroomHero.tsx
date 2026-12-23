"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export interface ShowroomHeroItem {
  id: string;
  title: string;
  eyebrow: string;
  brand: string;
  scale: string;
  price: string;
  image: string;
  href: string;
  availability: string;
  description: string;
}

export function ShowroomHero({ items }: { items: ShowroomHeroItem[] }) {
  const safeItems = useMemo(() => items.slice(0, 5), [items]);
  const [selected, setSelected] = useState(0);
  const item = safeItems[selected] ?? safeItems[0];

  if (!item) return null;

  return (
    <section className="showroom-hero relative isolate min-h-[calc(100vh-4rem)] overflow-hidden">
      <div className="showroom-tunnel" aria-hidden="true">
        <span className="tunnel-ring tunnel-ring-1" />
        <span className="tunnel-ring tunnel-ring-2" />
        <span className="tunnel-ring tunnel-ring-3" />
        <span className="tunnel-ring tunnel-ring-4" />
      </div>
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_50%_42%,rgba(255,110,24,0.18),transparent_28%),radial-gradient(circle_at_12%_12%,rgba(255,255,255,0.11),transparent_24%),linear-gradient(180deg,#020204_0%,#08090c_54%,#020203_100%)]" />
      <div className="showroom-floor" aria-hidden="true" />

      <div className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-7xl items-center gap-8 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[0.9fr_1.25fr] lg:pt-6">
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.28em] text-zinc-300 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-orange-500 shadow-[0_0_18px_rgba(255,110,24,0.95)]" />
            International collectibles showroom
          </div>
          <h1 className="mt-7 text-[clamp(3.7rem,8vw,7.8rem)] font-black leading-[0.78] tracking-[-0.09em] text-white">
            TESSARO
            <span className="mt-4 block bg-gradient-to-r from-zinc-100 via-zinc-400 to-orange-500 bg-clip-text text-[0.25em] font-extrabold uppercase tracking-[0.4em] text-transparent">
              Collectibles
            </span>
          </h1>
          <p className="mt-7 max-w-xl text-base leading-7 text-zinc-400 sm:text-lg">
            Enter a cinematic vault of diecast hypercars, JDM miniatures, anime figures and rare limited editions — curated for collectors in Sri Lanka and worldwide.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/shop" className="group rounded-full bg-orange-500 px-6 py-3 text-sm font-black uppercase tracking-[0.12em] text-black transition hover:bg-orange-400 hover:shadow-[0_0_34px_rgba(255,110,24,0.42)]">
              Explore collection <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
            </Link>
            <Link href={item.href} className="rounded-full border border-white/16 bg-white/[0.04] px-6 py-3 text-sm font-black uppercase tracking-[0.12em] text-white backdrop-blur transition hover:border-orange-400/60 hover:text-orange-200">
              View showcase piece
            </Link>
          </div>
          <div className="mt-10 grid max-w-xl grid-cols-3 divide-x divide-white/10 border-y border-white/10 text-center">
            {[
              ["4", "universes"],
              ["LK + global", "delivery"],
              ["Admin", "controlled"],
            ].map(([value, label]) => (
              <div key={label} className="px-3 py-4">
                <p className="text-sm font-black uppercase tracking-[0.14em] text-white">{value}</p>
                <p className="mt-1 text-[11px] uppercase tracking-[0.2em] text-zinc-500">{label}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 min-h-[520px] lg:min-h-[620px]">
          <div className="absolute left-1/2 top-[45%] h-[26rem] w-[26rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-orange-500/18 shadow-[0_0_120px_rgba(255,110,24,0.12)] sm:h-[33rem] sm:w-[33rem]" />
          <div className="absolute left-1/2 top-[45%] h-[19rem] w-[19rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10 sm:h-[25rem] sm:w-[25rem]" />
          <div key={item.id} className="hero-product absolute left-1/2 top-[44%] w-[min(88vw,620px)] -translate-x-1/2 -translate-y-1/2">
            <div className="hero-product-frame">
              {/* eslint-disable-next-line @next/next/no-img-element -- local administrator/demo showroom imagery; native lazy loading is intentional. */}
              <img src={item.image} alt={item.title} className="hero-product-image" />
            </div>
            <div className="hero-reflection" aria-hidden="true" />
          </div>

          <div key={`${item.id}-copy`} className="hero-copy absolute bottom-28 left-1/2 w-[min(92vw,620px)] -translate-x-1/2 rounded-3xl border border-white/10 bg-black/42 p-5 shadow-2xl backdrop-blur-xl sm:bottom-24">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.28em] text-orange-400">{item.eyebrow}</p>
                <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-3xl">{item.title}</h2>
                <p className="mt-2 text-sm text-zinc-400">{item.brand} · {item.scale} · {item.availability}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-[0.22em] text-zinc-500">Collector price</p>
                <p className="mt-1 text-2xl font-black text-white">{item.price}</p>
              </div>
            </div>
            <p className="mt-3 line-clamp-2 text-sm leading-6 text-zinc-400">{item.description}</p>
          </div>

          <div className="absolute bottom-0 left-1/2 flex w-[min(92vw,620px)] -translate-x-1/2 gap-2 overflow-x-auto pb-1">
            {safeItems.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setSelected(index)}
                className={`showroom-selector ${index === selected ? "showroom-selector-active" : ""}`}
                aria-pressed={index === selected}
              >
                <span className="block h-10 w-16 overflow-hidden rounded-lg bg-white/5">
                  {/* eslint-disable-next-line @next/next/no-img-element -- small local selector thumbnail. */}
                  <img src={entry.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                </span>
                <span className="mt-2 block max-w-28 truncate text-[10px] font-black uppercase tracking-[0.14em]">{entry.title}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

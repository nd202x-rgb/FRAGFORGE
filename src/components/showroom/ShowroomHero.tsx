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

function octagonPoints(cx: number, cy: number, width: number, height: number): string {
  const x = width / 2;
  const y = height / 2;
  const bevelX = width * 0.16;
  const bevelY = height * 0.22;
  return [
    [cx - x + bevelX, cy - y],
    [cx + x - bevelX, cy - y],
    [cx + x, cy - y + bevelY],
    [cx + x, cy + y - bevelY],
    [cx + x - bevelX, cy + y],
    [cx - x + bevelX, cy + y],
    [cx - x, cy + y - bevelY],
    [cx - x, cy - y + bevelY],
  ].map(([pointX, pointY]) => `${pointX},${pointY}`).join(" ");
}

export function ShowroomHero({ items }: { items: ShowroomHeroItem[] }) {
  const safeItems = useMemo(() => items.slice(0, 4), [items]);
  const [selected, setSelected] = useState(0);
  const item = safeItems[selected] ?? safeItems[0];

  if (!item) return null;

  return (
    <section className="showroom-hero relative isolate min-h-[calc(100vh-4rem)] overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(255,255,255,0.1),transparent_20%),radial-gradient(circle_at_50%_70%,rgba(255,110,24,0.16),transparent_31%),linear-gradient(180deg,#030304_0%,#08090c_48%,#020203_100%)]" />

      <svg className="tunnel-lines" viewBox="0 0 1200 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {Array.from({ length: 9 }, (_, index) => {
          const width = 190 + index * 116;
          const height = 108 + index * 66;
          return (
            <polygon
              key={index}
              className={`tunnel-line ${index % 3 === 0 ? "tunnel-line-orange" : ""}`}
              points={octagonPoints(600, 338, width, height)}
              style={{ animationDelay: `${index * -0.42}s` }}
            />
          );
        })}
        <path className="tunnel-light tunnel-light-orange" d="M600 338 L245 748" />
        <path className="tunnel-light tunnel-light-orange" d="M600 338 L955 748" />
        <path className="tunnel-light tunnel-light-white" d="M600 338 L180 18" />
        <path className="tunnel-light tunnel-light-white" d="M600 338 L1020 18" />
        <path className="tunnel-light tunnel-light-white tunnel-light-dim" d="M600 338 L600 8" />
      </svg>

      <div className="hero-ceiling" aria-hidden="true" />
      <div className="showroom-floor" aria-hidden="true" />

      <h1 className="hero-brand">
        TESSARO
        <span>COLLECTIBLES</span>
      </h1>

      <div className="hero-vignette" aria-hidden="true" />

      <div key={item.id} className="hero-product">
        {/* eslint-disable-next-line @next/next/no-img-element -- local administrator/demo showroom imagery; native lazy loading is intentional. */}
        <img src={item.image} alt={item.title} className="hero-product-image" />
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative reflection of the same local showroom image. */}
        <img src={item.image} alt="" className="hero-product-reflection" aria-hidden="true" />
        <div className="hero-turntable" aria-hidden="true" />
        <div className="hero-floor-glow" aria-hidden="true" />
      </div>

      <div key={`${item.id}-copy`} className="hero-copy">
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-orange-400">{item.eyebrow}</p>
        <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">{item.title}</h2>
        <p className="mt-2 text-xs uppercase tracking-[0.16em] text-zinc-400">{item.brand} · {item.scale} · {item.availability}</p>
        <div className="mt-4 flex items-end justify-between gap-4">
          <div>
            <p className="text-[10px] uppercase tracking-[0.22em] text-zinc-500">Collector price</p>
            <p className="mt-1 text-2xl font-black text-white">{item.price}</p>
          </div>
          <Link href={item.href} className="rounded-full bg-orange-500 px-4 py-2 text-[11px] font-black uppercase tracking-[0.14em] text-black transition hover:bg-orange-400 hover:shadow-[0_0_28px_rgba(255,110,24,0.44)]">
            View piece
          </Link>
        </div>
        <p className="mt-3 line-clamp-2 text-xs leading-5 text-zinc-400">{item.description}</p>
        <Link href="/shop" className="mt-4 inline-flex text-[11px] font-black uppercase tracking-[0.18em] text-white transition hover:text-orange-200">
          Explore full collection →
        </Link>
      </div>

      <div className="hero-selector-row" aria-label="Showcase product selector">
        {safeItems.map((entry, index) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setSelected(index)}
            className={`showroom-selector ${index === selected ? "showroom-selector-active" : ""}`}
            aria-pressed={index === selected}
            aria-label={`Show ${entry.title}`}
          >
            <span className="selector-image-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element -- small local selector thumbnail. */}
              <img src={entry.image} alt="" className="selector-image" loading="lazy" />
            </span>
            <span className="selector-number">{String(index + 1).padStart(2, "0")}</span>
          </button>
        ))}
      </div>

      <div className="hero-gauge" aria-hidden="true">
        <span />
      </div>
    </section>
  );
}

"use client";

import { useState } from "react";
import type { PublicProductImageDTO } from "@/lib/shop/types";

export function ProductGallery({ images, title }: { images: PublicProductImageDTO[]; title: string }) {
  const [selectedId, setSelectedId] = useState(images.find((image) => image.isPrimary)?.id ?? images[0]?.id ?? 0);
  const selected = images.find((image) => image.id === selectedId) ?? images[0];
  return (
    <div>
      <div className="store-image-frame product-stage aspect-[16/11]">
        {selected ? (
          // eslint-disable-next-line @next/next/no-img-element -- administrator-approved remote/local product asset; exact remote hosts are deliberately not broadly whitelisted.
          <img src={selected.url} alt={selected.alt || title} className="h-full w-full object-cover transition duration-500 hover:scale-[1.025]" />
        ) : (
          <div className="flex h-full items-center justify-center px-8 text-center text-xs font-bold uppercase tracking-[0.22em] text-zinc-400">
            Image pending rights verification
          </div>
        )}
      </div>
      {images.length > 1 && (
        <div className="mt-3 grid grid-cols-5 gap-2">
          {images.map((image) => (
            <button
              key={image.id}
              type="button"
              onClick={() => setSelectedId(image.id)}
              className={`store-image-frame aspect-square ${image.id === selected.id ? "ring-2 ring-zinc-950" : ""}`}
              aria-label={`Show image ${image.id}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- thumbnail uses the same administrator-approved asset source. */}
              <img src={image.url} alt="" className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

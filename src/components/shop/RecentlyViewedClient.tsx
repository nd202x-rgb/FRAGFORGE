"use client";

import { useEffect, useState } from "react";
import type { StorefrontProductDTO } from "@/lib/shop/types";
import { ProductCard } from "./ProductCard";

export function RecentlyViewedClient({ recordProductId, excludeProductId }: { recordProductId?: number; excludeProductId?: number }) {
  const [products, setProducts] = useState<StorefrontProductDTO[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (recordProductId) {
        await fetch("/api/shop/recently-viewed", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ productId: recordProductId }),
        }).catch(() => null);
      }
      const response = await fetch("/api/shop/recently-viewed").catch(() => null);
      const payload = response ? ((await response.json().catch(() => ({}))) as { data?: { products?: StorefrontProductDTO[] } }) : {};
      if (!cancelled) {
        setProducts((payload.data?.products ?? []).filter((product) => product.id !== excludeProductId).slice(0, 4));
        setLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [recordProductId, excludeProductId]);

  if (!loaded || products.length === 0) return null;
  return (
    <section className="mt-12">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Recently viewed</p>
          <h2 className="text-2xl font-black tracking-tight text-zinc-950">Continue browsing</h2>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((product) => <ProductCard key={product.id} product={product} />)}
      </div>
    </section>
  );
}

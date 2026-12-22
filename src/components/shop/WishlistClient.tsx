"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { StorefrontProductDTO } from "@/lib/shop/types";
import { ProductCard } from "./ProductCard";

async function loadWishlist(): Promise<StorefrontProductDTO[]> {
  const response = await fetch("/api/shop/wishlist", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as { data?: { products?: StorefrontProductDTO[] } };
  return payload.data?.products ?? [];
}

export function WishlistClient({ displayCurrency, countryCode }: { displayCurrency: string; countryCode: string | null }) {
  const [products, setProducts] = useState<StorefrontProductDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadWishlist().then((next) => {
      if (!cancelled) {
        setProducts(next);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [displayCurrency, countryCode]);

  const remove = async (productId: number) => {
    setError(null);
    const response = await fetch("/api/shop/wishlist", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId }),
    });
    const payload = (await response.json().catch(() => ({}))) as { data?: { products?: StorefrontProductDTO[] }; error?: string };
    if (!response.ok) {
      setError(payload.error ?? "Unable to remove product");
      return;
    }
    setProducts(payload.data?.products ?? []);
  };

  if (loading) return <div className="store-card p-10 text-center text-sm font-bold text-zinc-600">Loading wishlist…</div>;
  if (products.length === 0) {
    return (
      <div className="store-card p-10 text-center">
        <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Wishlist</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">No saved collectibles yet</h1>
        <p className="store-muted mx-auto mt-3 max-w-xl text-sm leading-6">
          Save products while browsing. Anonymous wishlist entries are tied to a secure server token and merge when you sign in.
        </p>
        <Link href="/shop" className="store-button mt-6">Discover collectibles</Link>
      </div>
    );
  }

  return (
    <div>
      {error && <p className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((product) => (
          <div key={product.id}>
            <ProductCard product={product} />
            <button type="button" className="store-button store-button-secondary mt-2 w-full" onClick={() => void remove(product.id)}>
              Remove from wishlist
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { StorefrontProductDTO } from "@/lib/shop/types";

async function loadCompare(): Promise<StorefrontProductDTO[]> {
  const response = await fetch("/api/shop/compare", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return [];
  const payload = (await response.json().catch(() => ({}))) as { data?: { products?: StorefrontProductDTO[] } };
  return payload.data?.products ?? [];
}

function row(label: string, value: (product: StorefrontProductDTO) => string) {
  return { label, value };
}

const ROWS = [
  row("Customer price", (product) => product.displayPrice?.formatted ?? "Unavailable"),
  row("Category", (product) => product.category?.name ?? "—"),
  row("Scale", (product) => product.scale ?? "Not verified"),
  row("Manufacturer", (product) => product.manufacturer ?? "Not verified"),
  row("Brand", (product) => product.brand ?? "Not verified"),
  row("Availability", (product) => product.availability.replaceAll("_", " ")),
  row("Variants", (product) => product.variants.length ? product.variants.map((variant) => variant.name).join(", ") : "No public variants"),
  row("Verified destination estimate", (product) => {
    const estimate = product.destination.deliveryEstimate;
    if (!estimate) return "Not available for selected destination";
    if (estimate.minDays != null && estimate.maxDays != null) return `${estimate.minDays}–${estimate.maxDays} days`;
    return `${estimate.minDays ?? estimate.maxDays} days`;
  }),
];

export function CompareClient({ displayCurrency, countryCode }: { displayCurrency: string; countryCode: string | null }) {
  const [products, setProducts] = useState<StorefrontProductDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void loadCompare().then((next) => {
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
    const response = await fetch("/api/shop/compare", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId }),
    });
    const payload = (await response.json().catch(() => ({}))) as { data?: { products?: StorefrontProductDTO[] } };
    setProducts(payload.data?.products ?? []);
  };

  if (loading) return <div className="store-card p-10 text-center text-sm font-bold text-zinc-600">Loading comparison…</div>;
  if (products.length === 0) {
    return (
      <div className="store-card p-10 text-center">
        <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Comparison</p>
        <h2 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">No products selected</h2>
        <p className="store-muted mx-auto mt-3 max-w-xl text-sm leading-6">
          Compare up to four published collectibles using only customer-safe public product facts. Supplier economics are never part of comparison data.
        </p>
        <Link href="/shop" className="store-button mt-6">Browse catalogue</Link>
      </div>
    );
  }

  const specificationNames = [...new Set(products.flatMap((product) => product.specifications.map((specification) => specification.name)))].sort((a, b) =>
    a.localeCompare(b),
  );

  return (
    <div className="store-card overflow-x-auto p-4">
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <thead>
          <tr>
            <th className="w-44 border-b border-zinc-950/10 p-3 align-top">
              <span className="store-label mb-0">Compare</span>
            </th>
            {products.map((product) => {
              const image = product.images.find((entry) => entry.isPrimary) ?? product.images[0];
              return (
                <th key={product.id} className="min-w-52 border-b border-zinc-950/10 p-3 align-top">
                  <Link href={`/shop/product/${product.slug}`} className="store-image-frame block aspect-square w-28">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element -- administrator-approved product asset.
                      <img src={image.url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full items-center justify-center text-center text-[9px] font-black uppercase text-zinc-400">No image</span>
                    )}
                  </Link>
                  <Link href={`/shop/product/${product.slug}`} className="mt-3 block text-base font-black text-zinc-950 hover:underline">
                    {product.title}
                  </Link>
                  <button type="button" className="store-button store-button-secondary mt-3 px-3 py-1.5 text-xs" onClick={() => void remove(product.id)}>
                    Remove
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((entry) => (
            <tr key={entry.label}>
              <th className="border-b border-zinc-950/8 p-3 text-xs font-black uppercase tracking-wider text-zinc-500">{entry.label}</th>
              {products.map((product) => (
                <td key={`${product.id}-${entry.label}`} className="border-b border-zinc-950/8 p-3 font-semibold text-zinc-800">
                  {entry.value(product)}
                </td>
              ))}
            </tr>
          ))}
          {specificationNames.map((name) => (
            <tr key={`specification-${name}`}>
              <th className="border-b border-zinc-950/8 p-3 text-xs font-black uppercase tracking-wider text-zinc-500">{name}</th>
              {products.map((product) => (
                <td key={`${product.id}-specification-${name}`} className="border-b border-zinc-950/8 p-3 font-semibold text-zinc-800">
                  {product.specifications.find((specification) => specification.name === name)?.value ?? "Not provided"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

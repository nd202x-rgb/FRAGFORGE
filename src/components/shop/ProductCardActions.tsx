"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { StorefrontProductDTO } from "@/lib/shop/types";

async function post(url: string, payload: unknown): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? "Request failed");
}

export function ProductCardActions({ product }: { product: StorefrontProductDTO }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();

  const run = async (kind: "cart" | "wishlist" | "compare") => {
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === "cart") {
        if (product.variants.length > 1) {
          router.push(`/shop/product/${product.slug}`);
          return;
        }
        await post("/api/shop/cart", {
          productId: product.id,
          variantId: product.variants[0]?.id ?? null,
          quantity: 1,
        });
        setMessage("Added to cart");
      } else {
        await post(`/api/shop/${kind}`, { productId: product.id });
        setMessage(kind === "wishlist" ? "Saved to wishlist" : "Added to comparison");
      }
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(null);
    }
  };

  const singleVariantAvailability = product.variants.length === 1 ? product.variants[0]?.availability : null;
  const directlyPurchasable =
    product.variants.length === 0
      ? product.availability === "available"
      : product.variants.length === 1
        ? singleVariantAvailability === "available"
        : true;

  return (
    <div className="mt-4">
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className="store-button px-2 py-2 text-xs" disabled={busy !== null || !directlyPurchasable} onClick={() => void run("cart")}>
          {busy === "cart" ? "Adding" : product.variants.length > 1 ? "Choose" : "Add"}
        </button>
        <button type="button" className="store-button store-button-secondary px-2 py-2 text-xs" disabled={busy !== null} onClick={() => void run("wishlist")}>
          Wishlist
        </button>
        <button type="button" className="store-button store-button-secondary px-2 py-2 text-xs" disabled={busy !== null} onClick={() => void run("compare")}>
          Compare
        </button>
      </div>
      {message && <p className="store-muted mt-2 text-xs">{message}</p>}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { StorefrontCartDTO } from "@/lib/shop/types";

async function readCart(): Promise<StorefrontCartDTO | null> {
  const response = await fetch("/api/shop/cart", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  const payload = (await response.json().catch(() => ({}))) as { data?: { cart?: StorefrontCartDTO } };
  return payload.data?.cart ?? null;
}

export function CartClient({ displayCurrency, countryCode, checkoutEnabled = false }: { displayCurrency: string; countryCode: string | null; checkoutEnabled?: boolean }) {
  const [cart, setCart] = useState<StorefrontCartDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void readCart().then((next) => {
      if (!cancelled) {
        setCart(next);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [displayCurrency, countryCode]);

  const mutate = async (method: "PATCH" | "DELETE", payload: object, itemId: number | null = null) => {
    setBusyItem(itemId);
    setError(null);
    try {
      const response = await fetch("/api/shop/cart", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { data?: { cart?: StorefrontCartDTO }; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Cart update failed");
      setCart(data.data?.cart ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Cart update failed");
    } finally {
      setBusyItem(null);
    }
  };

  if (loading) {
    return <div className="store-card p-10 text-center text-sm font-bold text-zinc-600">Loading secure server cart…</div>;
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div className="store-card p-10 text-center">
        <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Cart</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">Your cart is empty</h1>
        <p className="store-muted mx-auto mt-3 max-w-xl text-sm leading-6">
          Add verified collectibles from the catalogue. Carts are stored server-side using a secure opaque browser token and merge into your account when you sign in.
        </p>
        <Link href="/shop" className="store-button mt-6">Browse collectibles</Link>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section className="space-y-4">
        {cart.unavailableItems.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-black">Some cart items need attention</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {cart.unavailableItems.map((item) => (
                <li key={item.cartItemId}>
                  <strong>{item.productTitle}</strong>: {item.reason}{" "}
                  <button type="button" className="ml-2 font-black underline" disabled={busyItem === item.cartItemId} onClick={() => void mutate("DELETE", { itemId: item.cartItemId }, item.cartItemId)}>
                    Remove item
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 font-semibold">Checkout is blocked until every unavailable item is explicitly removed; the server never silently creates a partial order.</p>
          </div>
        )}
        {cart.items.map((item) => (
          <article key={item.id} className="store-card grid gap-4 p-4 sm:grid-cols-[110px_1fr_auto]">
            <Link href={`/shop/product/${item.productSlug}`} className="store-image-frame aspect-square">
              {item.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- administrator-approved product asset.
                <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full items-center justify-center text-[10px] font-black uppercase tracking-widest text-zinc-400">No image</span>
              )}
            </Link>
            <div>
              <Link href={`/shop/product/${item.productSlug}`} className="text-lg font-black text-zinc-950 hover:underline">
                {item.productTitle}
              </Link>
              {item.variantName && <p className="store-muted mt-1 text-sm">Variant: {item.variantName}</p>}
              <p className="store-muted mt-2 text-sm">{item.displayUnitPrice.formatted} each</p>
              <div className="mt-4 flex items-center gap-2">
                <label className="store-label mb-0" htmlFor={`quantity-${item.id}`}>Qty</label>
                <input
                  key={`${item.id}-${item.quantity}`}
                  id={`quantity-${item.id}`}
                  className="store-input w-20"
                  type="number"
                  min={0}
                  max={99}
                  defaultValue={item.quantity}
                  disabled={busyItem === item.id}
                  onBlur={(event) => {
                    const quantity = Math.min(Math.max(Number.parseInt(event.target.value || "0", 10) || 0, 0), 99);
                    if (quantity !== item.quantity) void mutate("PATCH", { itemId: item.id, quantity }, item.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                <button type="button" className="store-button store-button-secondary px-3 py-2 text-xs" disabled={busyItem === item.id} onClick={() => void mutate("DELETE", { itemId: item.id }, item.id)}>
                  Remove
                </button>
              </div>
            </div>
            <div className="text-left sm:text-right">
              <p className="store-label">Line total</p>
              <p className="text-xl font-black text-zinc-950">{item.displayLineTotal.formatted}</p>
            </div>
          </article>
        ))}
      </section>

      <aside className="store-card h-fit p-6 lg:sticky lg:top-24">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Order summary</p>
        <div className="mt-5 flex items-center justify-between border-b border-zinc-950/10 pb-4">
          <span className="store-muted text-sm">Subtotal</span>
          <span className="text-2xl font-black text-zinc-950">{cart.displaySubtotal.formatted}</span>
        </div>
        {cart.conversionNotice && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{cart.conversionNotice}</p>}
        <p className="store-muted mt-4 text-sm leading-6">
          {cart.priceDestinationCountryCode
            ? `Item unit prices and this subtotal are localized using verified delivery economics for ${cart.priceDestinationCountryCode}, matching the server checkout calculation for the same destination before customer shipping is added.`
            : "Select a supported destination to localize item unit prices using verified destination delivery economics; without verified destination facts checkout remains unavailable rather than charging a different hidden price."}{" "}
          Shipping is calculated only after destination and product-specific delivery facts are verified. Import duties/taxes may apply and are not included.
        </p>
        <Link href="/checkout" className="store-button mt-5 w-full" title={checkoutEnabled ? "Continue to secure server-side checkout" : "Continue to server-side checkout review; payment is currently disabled"}>
          {checkoutEnabled ? "Continue to checkout" : "Review checkout availability"}
        </Link>
        <p className="store-muted mt-3 text-center text-xs">
          {checkoutEnabled
            ? "Secure hosted checkout is enabled. Orders are fulfilled only after signed webhook payment verification."
            : "Card payment is currently disabled because provider approval, credentials and webhook-tested integration are incomplete."}
        </p>
        <button type="button" className="store-button store-button-secondary mt-3 w-full" onClick={() => void mutate("DELETE", {})}>
          Clear cart
        </button>
        {error && <p className="mt-3 text-sm font-bold text-red-700">{error}</p>}
      </aside>
    </div>
  );
}

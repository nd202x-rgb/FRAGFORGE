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

export function ProductPurchasePanel({ product, checkoutEnabled = false }: { product: StorefrontProductDTO; checkoutEnabled?: boolean }) {
  const [variantId, setVariantId] = useState<number | null>(product.variants[0]?.id ?? null);
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();
  const selectedVariant = product.variants.find((variant) => variant.id === variantId) ?? product.variants[0];
  const displayPrice = selectedVariant
    ? product.displayVariantPrices[String(selectedVariant.id)] ?? product.displayPrice
    : product.displayPrice;
  const selectedVariantDelivery = selectedVariant
    ? product.destination.variantDelivery[String(selectedVariant.id)]
    : null;
  const selectedAvailability = selectedVariant?.availability ?? product.availability;
  const selectedPriceLocalized = Boolean(
    product.priceDestinationCountryCode &&
      (selectedVariant ? product.localizedVariantPrices[String(selectedVariant.id)] : product.localizedBasePrice),
  );

  const run = async (kind: "cart" | "wishlist" | "compare") => {
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === "cart") {
        await post("/api/shop/cart", { productId: product.id, variantId: selectedVariant?.id ?? null, quantity });
        setMessage("Added to your server-side cart.");
      } else {
        await post(`/api/shop/${kind}`, { productId: product.id });
        setMessage(kind === "wishlist" ? "Saved to wishlist." : "Added to comparison.");
      }
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="store-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="store-label">
            {selectedPriceLocalized
              ? `Customer price for ${product.priceDestinationCountryCode}`
              : product.priceDestinationCountryCode
                ? "Destination-neutral customer price"
                : "Customer price"}
          </p>
          <p className="text-4xl font-black tracking-tight text-zinc-950">{displayPrice?.formatted ?? "Price unavailable"}</p>
          {displayPrice && !displayPrice.conversionAvailable && (
            <p className="store-muted mt-1 text-xs">Original selling currency shown because no audited FX conversion rate is active.</p>
          )}
          {product.priceDestinationCountryCode && !selectedPriceLocalized && (
            <p className="mt-1 text-xs font-semibold text-amber-800">
              Exact verified destination economics are unavailable for this selection, so checkout remains blocked rather than charging a different hidden price.
            </p>
          )}
        </div>
        <span className={`store-chip ${selectedAvailability === "available" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          {selectedAvailability === "available" ? "Available" : selectedAvailability === "unavailable" ? "Unavailable" : "Availability unknown"}
        </span>
      </div>

      {product.variants.length > 0 && (
        <div className="mt-5">
          <span className="store-label">Variant</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {product.variants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                onClick={() => setVariantId(variant.id)}
                className={`rounded-xl border px-3 py-3 text-left text-sm transition-colors ${
                  variant.id === selectedVariant?.id ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-300 bg-white hover:border-zinc-950"
                }`}
              >
                <span className="block font-bold">{variant.name}</span>
                <span className={`mt-1 block text-xs ${variant.id === selectedVariant?.id ? "text-zinc-300" : "text-zinc-500"}`}>
                  {variant.stockStatus.replaceAll("_", " ")} · {variant.availability.replaceAll("_", " ")} · SKU {variant.sku}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 grid grid-cols-[110px_1fr] gap-3">
        <label>
          <span className="store-label">Quantity</span>
          <input
            className="store-input"
            type="number"
            min={1}
            max={99}
            value={quantity}
            onChange={(event) => setQuantity(Math.min(Math.max(Number.parseInt(event.target.value || "1", 10) || 1, 1), 99))}
          />
        </label>
        <div className="flex items-end">
          <button
            type="button"
            className="store-button w-full py-3"
            disabled={busy !== null || selectedAvailability !== "available" || !displayPrice}
            onClick={() => void run("cart")}
          >
            {busy === "cart" ? "Adding…" : selectedAvailability === "available" ? "Add to cart" : selectedAvailability === "unavailable" ? "Selected variant unavailable" : "Availability unverified"}
          </button>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="store-button store-button-secondary" disabled={busy !== null} onClick={() => void run("wishlist")}>
          Save to wishlist
        </button>
        <button type="button" className="store-button store-button-secondary" disabled={busy !== null} onClick={() => void run("compare")}>
          Compare
        </button>
      </div>
      {selectedVariantDelivery && product.destination.zoneStatus === "supported" && (
        <p className={`mt-4 rounded-xl border p-3 text-xs font-semibold leading-5 ${
          selectedVariantDelivery.status === "verified"
            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
            : "border-amber-200 bg-amber-50 text-amber-900"
        }`}>
          {selectedVariantDelivery.status === "verified"
            ? "The selected variant has verified delivery evidence for your chosen destination. Delivery times remain estimates, not guarantees."
            : "The selected variant does not have verified delivery evidence for your chosen destination. Checkout must not promise or accept unsupported delivery."}
        </p>
      )}
      {message && <p className="store-muted mt-3 text-sm">{message}</p>}
      <p className="store-muted mt-4 border-t border-zinc-950/10 pt-4 text-xs leading-5">
        {checkoutEnabled
          ? "Secure hosted checkout is enabled for verified destinations. Payment is captured only after provider verification, and delivery is manually reviewed."
          : "Checkout and card payment are currently disabled because provider approval, credentials and webhook testing are incomplete. Delivery is manually reviewed after verified payment in the full workflow."}
      </p>
    </div>
  );
}

import Link from "next/link";
import type { StorefrontProductDTO } from "@/lib/shop/types";
import { ProductCardActions } from "./ProductCardActions";

function deliveryLabel(product: StorefrontProductDTO): string {
  const estimate = product.destination.deliveryEstimate;
  if (product.destination.productDeliveryStatus === "verified" && estimate && (estimate.minDays != null || estimate.maxDays != null)) {
    if (estimate.minDays != null && estimate.maxDays != null) return `${estimate.minDays}–${estimate.maxDays} day delivery estimate`;
    return `${estimate.minDays ?? estimate.maxDays} day delivery estimate`;
  }
  if (product.destination.zoneStatus === "unsupported") return "Destination unsupported";
  if (product.destination.productDeliveryStatus === "unverified") return "Delivery verification pending";
  return "Select destination for delivery";
}

export function ProductCard({ product, actions = true }: { product: StorefrontProductDTO; actions?: boolean }) {
  const image = product.images.find((entry) => entry.isPrimary) ?? product.images[0];
  return (
    <article className="store-card store-card-hover flex h-full flex-col p-3">
      <Link href={`/shop/product/${product.slug}`} className="block">
        <div className="store-image-frame aspect-square">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- administrator-approved remote/local product asset; exact supplier hosts are not broadly whitelisted.
            <img src={image.url} alt={image.alt || product.title} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-xs font-bold uppercase tracking-[0.2em] text-zinc-400">
              Image pending rights verification
            </div>
          )}
        </div>
      </Link>
      <div className="flex flex-1 flex-col pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {product.category && <span className="store-chip">{product.category.name}</span>}
          {product.scale && <span className="store-chip">{product.scale}</span>}
        </div>
        <Link href={`/shop/product/${product.slug}`} className="mt-3 text-lg font-black leading-tight tracking-tight text-zinc-950 hover:underline">
          {product.title}
        </Link>
        <p className="store-muted mt-1 text-sm">
          {[product.brand, product.manufacturer].filter(Boolean).join(" · ") || "Verified collectible"}
        </p>
        <div className="mt-auto pt-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xl font-black tracking-tight text-zinc-950">{product.displayPrice?.formatted ?? "Price unavailable"}</p>
              {product.displayPrice && !product.displayPrice.conversionAvailable && (
                <p className="store-muted text-[11px]">Original currency shown; audited FX rate pending.</p>
              )}
            </div>
            <span className={`store-chip ${product.availability === "available" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : ""}`}>
              {product.availability === "available" ? "Available" : product.availability === "unavailable" ? "Unavailable" : "Availability unknown"}
            </span>
          </div>
          <p className="store-muted mt-2 text-xs">{deliveryLabel(product)}</p>
          {actions && <ProductCardActions product={product} />}
        </div>
      </div>
    </article>
  );
}

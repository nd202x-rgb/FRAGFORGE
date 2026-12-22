import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductCard } from "@/components/shop/ProductCard";
import { ProductGallery } from "@/components/shop/ProductGallery";
import { ProductPurchasePanel } from "@/components/shop/ProductPurchasePanel";
import { checkoutPubliclyEnabled } from "@/lib/shop/payments";
import { RecentlyViewedClient } from "@/components/shop/RecentlyViewedClient";
import { getPublishedProductBySlug, listRelatedProducts } from "@/lib/shop/catalog";
import { readShopPreferences } from "@/lib/shop/identity";
import { decorateProductForStorefront, decorateProductsForStorefront } from "@/lib/shop/storefront";

export const dynamic = "force-dynamic";

function estimateText(estimate: { minDays: number | null; maxDays: number | null } | null): string | null {
  if (!estimate) return null;
  if (estimate.minDays != null && estimate.maxDays != null) return `${estimate.minDays}–${estimate.maxDays} days`;
  if (estimate.minDays != null) return `from ${estimate.minDays} days`;
  if (estimate.maxDays != null) return `up to ${estimate.maxDays} days`;
  return null;
}

export async function generateMetadata(props: PageProps<"/shop/product/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const product = getPublishedProductBySlug(slug);
  if (!product) return {};
  return { title: product.title, description: product.description.slice(0, 160) || `${product.title} collectible` };
}

export default async function ProductPage(props: PageProps<"/shop/product/[slug]">) {
  const { slug } = await props.params;
  const publicProduct = getPublishedProductBySlug(slug);
  if (!publicProduct) notFound();
  const preference = await readShopPreferences();
  const product = decorateProductForStorefront(publicProduct, preference);
  const related = decorateProductsForStorefront(listRelatedProducts(publicProduct), preference);
  const verifiedEstimate = estimateText(product.destination.deliveryEstimate);

  return (
    <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <Link href="/shop" className="store-muted hover:text-zinc-950">Catalogue</Link>
        <span className="text-zinc-400">/</span>
        {product.category && (
          <>
            <Link href={`/shop/category/${product.category.slug}`} className="store-muted hover:text-zinc-950">{product.category.name}</Link>
            <span className="text-zinc-400">/</span>
          </>
        )}
        <span className="font-bold text-zinc-950">{product.title}</span>
      </div>

      <section className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_430px]">
        <div>
          <ProductGallery images={product.images} title={product.title} />
          <div className="store-card mt-6 p-6">
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Description</p>
            <div className="mt-4 whitespace-pre-line text-sm leading-7 text-zinc-700">
              {product.description || "The administrator has not added a public description for this verified product yet."}
            </div>
          </div>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
          <div>
            <div className="flex flex-wrap gap-2">
              {product.category && <span className="store-chip">{product.category.name}</span>}
              {product.scale && <span className="store-chip">Scale {product.scale}</span>}
              {product.brand && <span className="store-chip">{product.brand}</span>}
            </div>
            <h1 className="store-heading-serif mt-3 text-4xl font-black text-zinc-950 sm:text-5xl">{product.title}</h1>
            <p className="store-muted mt-2 text-sm">
              {[product.manufacturer, product.brand].filter(Boolean).join(" · ") || "Manufacturer/brand details are shown only when verified."}
            </p>
          </div>

          <ProductPurchasePanel product={product} checkoutEnabled={checkoutPubliclyEnabled()} />

          <div className="store-card p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-black text-zinc-950">Delivery & destination</h2>
              <span className={`store-chip ${
                product.destination.productDeliveryStatus === "verified"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}>
                {product.destination.productDeliveryStatus === "verified"
                  ? "Destination verified"
                  : product.destination.productDeliveryStatus === "partially_verified"
                    ? "Variant-specific"
                    : product.destination.zoneStatus === "unsupported"
                      ? "Unsupported"
                      : product.destination.zoneStatus === "not_selected"
                        ? "Select destination"
                        : "Verification pending"}
              </span>
            </div>
            <p className="store-muted mt-3 text-sm leading-6">{product.destination.message}</p>
            <dl className="mt-4 space-y-3 text-sm">
              {verifiedEstimate && (
                <div className="flex justify-between gap-4">
                  <dt className="store-muted">Verified product estimate</dt>
                  <dd className="font-bold text-zinc-950">{verifiedEstimate}</dd>
                </div>
              )}
              {product.destination.customerShippingRate && (
                <div className="flex justify-between gap-4">
                  <dt className="store-muted">Customer shipping from</dt>
                  <dd className="font-bold text-zinc-950">{product.destination.customerShippingRate.price.formatted}</dd>
                </div>
              )}
              {product.destination.productDeliveryStatus === "verified" && product.destination.customerShippingRate && estimateText({
                minDays: product.destination.customerShippingRate.minDeliveryDays,
                maxDays: product.destination.customerShippingRate.maxDeliveryDays,
              }) && (
                <div className="flex justify-between gap-4">
                  <dt className="store-muted">Zone estimate</dt>
                  <dd className="font-bold text-zinc-950">
                    {estimateText({
                      minDays: product.destination.customerShippingRate.minDeliveryDays,
                      maxDays: product.destination.customerShippingRate.maxDeliveryDays,
                    })}
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
              {product.destination.importDutyNotice ||
                "Import duties, taxes and customs charges may apply depending on destination and are the customer's responsibility unless explicitly stated. Delivery times are estimates, not guarantees."}
            </p>
          </div>
        </aside>
      </section>

      <section className="mt-10 grid gap-5 lg:grid-cols-2">
        <div className="store-card p-6">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Specifications</p>
          {product.specifications.length > 0 ? (
            <dl className="mt-4 divide-y divide-zinc-950/8">
              {product.specifications.map((specification) => (
                <div key={specification.name} className="grid gap-1 py-3 sm:grid-cols-[180px_1fr]">
                  <dt className="text-sm font-bold text-zinc-950">{specification.name}</dt>
                  <dd className="store-muted text-sm">{specification.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="store-muted mt-4 text-sm">No public specifications have been verified for this product yet.</p>
          )}
        </div>
        <div className="store-card p-6">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Variants</p>
          {product.variants.length > 0 ? (
            <div className="mt-4 space-y-3">
              {product.variants.map((variant) => (
                <div key={variant.id} className="rounded-xl border border-zinc-950/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-zinc-950">{variant.name}</p>
                    <span className="store-chip">{variant.stockStatus.replaceAll("_", " ")}</span>
                  </div>
                  {Object.keys(variant.attributes).length > 0 && (
                    <p className="store-muted mt-1 text-xs">
                      {Object.entries(variant.attributes).map(([key, value]) => `${key}: ${value}`).join(" · ")}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="store-muted mt-4 text-sm">No variants are configured.</p>
          )}
        </div>
      </section>

      {related.length > 0 && (
        <section className="mt-12">
          <div className="mb-5">
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Related products</p>
            <h2 className="text-2xl font-black tracking-tight text-zinc-950">More from {product.category?.name ?? "this collection"}</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {related.map((entry) => <ProductCard key={entry.id} product={entry} />)}
          </div>
        </section>
      )}

      <RecentlyViewedClient recordProductId={product.id} excludeProductId={product.id} />
    </main>
  );
}

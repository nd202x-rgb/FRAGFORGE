import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getAdminProduct } from "@/lib/shop/catalog";
import { listSupplyDestinations } from "@/lib/shop/suppliers";
import { ApprovalQueueClient } from "@/components/admin/ApprovalQueueClient";
import { AdminProductEditClient } from "@/components/admin/AdminProductEditClient";
import { getDb } from "@/lib/db";

export const metadata: Metadata = { title: "Review product" };
export const dynamic = "force-dynamic";

function money(value: { amountMinor: number; currency: string } | null | undefined): string {
  if (!value) return "not calculated";
  return new Intl.NumberFormat("en", { style: "currency", currency: value.currency }).format(value.amountMinor / 100);
}

export default async function AdminProductReviewPage(props: PageProps<"/admin/products/[id]">) {
  const actor = await requireAdmin();
  const { id } = await props.params;
  const productId = Number.parseInt(id, 10);
  if (!Number.isSafeInteger(productId) || productId <= 0) notFound();
  const product = getAdminProduct(productId, actor);
  if (!product) notFound();

  const destinationsBySupply = new Map(
    product.supply.map((supply) => [supply.id, listSupplyDestinations(supply.id, actor)]),
  );

  const db = getDb();
  const adminImages = db
    .prepare(
      `SELECT id, url, alt, rights_status AS rightsStatus, source_type AS sourceType, is_primary AS isPrimary
       FROM shop_product_images WHERE product_id = ? ORDER BY sort_order, id`,
    )
    .all(productId) as unknown as Array<{
    id: number;
    url: string;
    alt: string;
    rightsStatus: string;
    sourceType: string;
    isPrimary: number;
  }>;
  const categories = db
    .prepare("SELECT id, name FROM shop_categories ORDER BY name")
    .all() as unknown as Array<{ id: number; name: string }>;
  const adminVariants = db
    .prepare(
      `SELECT id, sku, name, supplier_variant_id AS supplierVariantId, stock_status AS stockStatus,
              is_active AS isActive, sort_order AS sortOrder
       FROM shop_product_variants WHERE product_id = ? ORDER BY sort_order, id`,
    )
    .all(productId) as unknown as Array<{
    id: number;
    sku: string;
    name: string;
    supplierVariantId: string | null;
    stockStatus: string;
    isActive: number;
    sortOrder: number;
  }>;
  const adminSpecifications = db
    .prepare(
      `SELECT id, name, value, sort_order AS sortOrder
       FROM shop_product_specifications WHERE product_id = ? ORDER BY sort_order, id`,
    )
    .all(productId) as unknown as Array<{ id: number; name: string; value: string; sortOrder: number }>;

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <Link href="/admin/products/approval" className="admin-muted text-sm font-bold hover:text-zinc-950">← Approval queue</Link>
      <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap gap-2">
            <span className="admin-chip">{product.status.replaceAll("_", " ")}</span>
            <span className="admin-chip">rights: {product.contentRightsStatus}</span>
            <span className="admin-chip">authenticity: {product.authenticityStatus}</span>
          </div>
          <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">{product.title}</h1>
          <p className="admin-muted mt-2 text-sm">/{product.slug} · created {new Date(product.createdAt).toLocaleString()} · updated {new Date(product.updatedAt).toLocaleString()}</p>
        </div>
      </div>

      <section className="mt-6">
        <ApprovalQueueClient
          rows={[{
            productId: product.id,
            slug: product.slug,
            title: product.title,
            status: product.status,
            contentRightsStatus: product.contentRightsStatus,
            authenticityStatus: product.authenticityStatus,
            verifiedAt: product.verifiedAt,
            createdAt: product.createdAt,
          }]}
        />
      </section>

      <div className="mt-6 grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
        <section className="admin-card p-5">
          <h2 className="text-xl font-black">Public catalog draft</h2>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="font-bold text-zinc-500">Scale</dt><dd>{product.scale ?? "blank — unverified"}</dd></div>
            <div><dt className="font-bold text-zinc-500">Manufacturer</dt><dd>{product.manufacturer ?? "blank — unverified"}</dd></div>
            <div><dt className="font-bold text-zinc-500">Brand/IP</dt><dd>{product.brand ?? "blank"}</dd></div>
            <div><dt className="font-bold text-zinc-500">Category</dt><dd>{product.category?.name ?? "uncategorized"}</dd></div>
            <div><dt className="font-bold text-zinc-500">Customer selling price</dt><dd>{money(product.price)}</dd></div>
            <div><dt className="font-bold text-zinc-500">Availability</dt><dd>{product.availability}</dd></div>
          </dl>
          <p className="mt-4 whitespace-pre-wrap rounded-xl bg-zinc-50 p-4 text-sm leading-6">{product.description || "No description entered."}</p>
          <h3 className="mt-5 font-black">Variants</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {product.variants.map((variant) => (
              <li key={variant.id} className="rounded-lg border border-zinc-200 p-3">
                <strong>{variant.name}</strong> · SKU {variant.sku} · {variant.stockStatus.replaceAll("_", " ")} · price {money(variant.price)}
              </li>
            ))}
          </ul>
          <h3 className="mt-5 font-black">Images/rights</h3>
          {product.images.length === 0 ? <p className="admin-muted mt-2 text-sm">No images entered.</p> : (
            <ul className="mt-2 space-y-2 text-sm">
              {product.images.map((image) => <li key={image.id} className="break-all rounded-lg bg-zinc-50 p-2">{image.url} — {image.alt || "no alt"}</li>)}
            </ul>
          )}
          <p className="admin-muted mt-3 text-xs leading-5">Image URLs are shown only in this authorized admin review. Publication is blocked while image/content rights are unverified.</p>
        </section>

        <section className="space-y-5">
          <div className="admin-card p-5">
            <h2 className="text-xl font-black">Private supplier economics</h2>
            <p className="admin-muted mt-1 text-sm">Admin-only data. It must never be copied into public pages, client catalog APIs or customer emails.</p>
            {product.supply.map((supply) => (
              <div key={supply.id} className="mt-4 rounded-xl border border-zinc-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-black">{supply.supplierName}</h3>
                  <Link href={`/admin/suppliers?supplyId=${supply.id}`} className="admin-button admin-button-secondary">Edit availability/costs</Link>
                </div>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <div><dt className="font-bold text-zinc-500">Supplier buying price</dt><dd>{money(supply.cost)}</dd></div>
                  <div><dt className="font-bold text-zinc-500">Supplier shipping</dt><dd>{money(supply.supplierShipping)}</dd></div>
                  <div><dt className="font-bold text-zinc-500">Other costs</dt><dd>{money(supply.otherCost)}</dd></div>
                  <div><dt className="font-bold text-zinc-500">Availability</dt><dd>{supply.availabilityState.replaceAll("_", " ")}</dd></div>
                  <div><dt className="font-bold text-zinc-500">Stock</dt><dd>{supply.stockQuantity ?? "unknown"}</dd></div>
                  <div><dt className="font-bold text-zinc-500">Delivery</dt><dd>{supply.deliveryMinDays ?? "?"}–{supply.deliveryMaxDays ?? "?"} days</dd></div>
                </dl>
                <p className="mt-3 break-all text-sm"><span className="font-bold text-zinc-500">Supplier product URL:</span> {supply.supplierProductUrl}</p>
                <p className="admin-muted mt-2 text-sm">Verified: {supply.verifiedAt ? new Date(supply.verifiedAt).toLocaleString() : "not verified"} · {supply.verificationNotes}</p>
                <h4 className="mt-4 text-sm font-black">Destination-specific facts</h4>
                {(destinationsBySupply.get(supply.id) ?? []).length === 0 ? (
                  <p className="admin-muted mt-1 text-sm">No verified destination rows.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead><tr className="text-xs uppercase tracking-wide text-zinc-500"><th className="py-1">Country</th><th>Shipping</th><th>Delivery</th><th>Verified</th><th>Notes</th></tr></thead>
                      <tbody>
                        {(destinationsBySupply.get(supply.id) ?? []).map((destination) => (
                          <tr key={destination.id} className="border-t border-zinc-100">
                            <td className="py-2 font-bold">{destination.countryCode}</td>
                            <td>{destination.shippingCostMinor === null || !destination.currency ? "unverified" : money({ amountMinor: destination.shippingCostMinor, currency: destination.currency })}</td>
                            <td>{destination.deliveryMinDays ?? "?"}–{destination.deliveryMaxDays ?? "?"} days</td>
                            <td>{destination.verifiedAt ? new Date(destination.verifiedAt).toLocaleDateString() : "unverified"}</td>
                            <td className="max-w-xs truncate">{destination.notes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="admin-card p-5">
            <h2 className="text-xl font-black">Private pricing calculation</h2>
            {product.pricing ? (
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="font-bold text-zinc-500">Total cost</dt><dd>{money(product.pricing.totalCost)}</dd></div>
                <div><dt className="font-bold text-zinc-500">Customer selling price</dt><dd>{money(product.pricing.sellingPrice)}</dd></div>
                <div><dt className="font-bold text-zinc-500">Estimated profit</dt><dd>{money(product.pricing.estimatedProfit)}</dd></div>
                <div><dt className="font-bold text-zinc-500">Estimated margin</dt><dd>{(product.pricing.estimatedMarginBp / 100).toFixed(2)}%</dd></div>
              </dl>
            ) : (
              <p className="admin-muted mt-3 text-sm">No pricing snapshot yet. Configure an active pricing rule and publish/recalculate server-side.</p>
            )}
          </div>

          <div className="admin-card p-5">
            <h2 className="text-xl font-black">Verification notes</h2>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{product.verificationNotes}</p>
            <h3 className="mt-4 font-black">Authenticity notes</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{product.authenticityNotes || "No notes entered."}</p>
          </div>
        </section>
      </div>

      <section className="mt-6">
        <AdminProductEditClient
          productId={product.id}
          initial={{
            title: product.title,
            description: product.description,
            scale: product.scale,
            manufacturer: product.manufacturer,
            brand: product.brand,
            categoryId: product.category?.id ?? null,
            verificationNotes: product.verificationNotes,
          }}
          images={adminImages.map((image) => ({ ...image, isPrimary: image.isPrimary === 1 }))}
          variants={adminVariants.map((variant) => ({ ...variant, isActive: variant.isActive === 1 }))}
          specifications={adminSpecifications.map((specification) => ({ ...specification }))}
          categories={categories.map((category) => ({ ...category }))}
        />
      </section>
    </main>
  );
}

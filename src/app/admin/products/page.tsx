import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { listAdminProductEconomics } from "@/lib/shop/dashboard";

export const metadata: Metadata = { title: "Products" };
export const dynamic = "force-dynamic";

function money(amountMinor: number | null, currency: string | null): string {
  if (amountMinor === null || !currency) return "—";
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

function margin(bp: number | null): string {
  if (bp === null) return "—";
  return `${(bp / 100).toFixed(1)}%`;
}

export default async function AdminProductsPage() {
  const actor = await requireAdmin();
  const rows = listAdminProductEconomics(actor);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-zinc-950">Products &amp; private economics</h1>
          <p className="admin-muted mt-1 max-w-3xl text-sm">
            Supplier cost, shipping, other costs, profit and margin are private admin-only data. They must never be copied
            into public pages, public API responses, client catalog code or customer emails.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/products/import" className="admin-button">Import product</Link>
          <Link href="/admin/products/approval" className="admin-button admin-button-secondary">Approval queue</Link>
        </div>
      </div>

      <div className="admin-card mt-6 overflow-x-auto">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-900/10 text-xs uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Supplier</th>
              <th className="px-4 py-3 text-right">Cost</th>
              <th className="px-4 py-3 text-right">Supp. shipping</th>
              <th className="px-4 py-3 text-right">Other</th>
              <th className="px-4 py-3 text-right">Total cost</th>
              <th className="px-4 py-3 text-right">Selling</th>
              <th className="px-4 py-3 text-right">Profit</th>
              <th className="px-4 py-3 text-right">Margin</th>
              <th className="px-4 py-3">Availability / delivery</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-10 text-center text-sm text-zinc-500">
                  No products yet. Import a verified product to begin; no fake inventory is seeded.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.productId} className="border-b border-zinc-900/5 align-top last:border-0">
                <td className="px-4 py-3">
                  <Link href={`/admin/products/${row.productId}`} className="font-bold hover:underline">{row.title}</Link>
                  <p className="admin-muted text-xs">/{row.slug} · {row.categoryName ?? "uncategorized"}</p>
                </td>
                <td className="px-4 py-3"><span className="admin-chip">{row.status.replaceAll("_", " ")}</span></td>
                <td className="px-4 py-3">
                  {row.supplierName ?? "—"}
                  {row.supplierProductUrl && (
                    <p className="admin-muted max-w-[180px] truncate text-xs" title={row.supplierProductUrl}>
                      {row.supplierProductUrl}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 text-right">{money(row.supplierCostMinor, row.costCurrency)}</td>
                <td className="px-4 py-3 text-right">{money(row.supplierShippingMinor, row.costCurrency)}</td>
                <td className="px-4 py-3 text-right">{money(row.otherCostMinor, row.costCurrency)}</td>
                <td className="px-4 py-3 text-right">{money(row.totalCostMinor, row.sellingCurrency)}</td>
                <td className="px-4 py-3 text-right font-bold">{money(row.sellingPriceMinor, row.sellingCurrency)}</td>
                <td className="px-4 py-3 text-right font-bold text-emerald-700">{money(row.profitMinor, row.sellingCurrency)}</td>
                <td className="px-4 py-3 text-right">{margin(row.marginBp)}</td>
                <td className="px-4 py-3 text-xs">
                  {(row.availabilityState ?? "unknown").replaceAll("_", " ")}
                  {row.deliveryMinDays !== null && row.deliveryMaxDays !== null && (
                    <p className="admin-muted">{row.deliveryMinDays}–{row.deliveryMaxDays} days</p>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

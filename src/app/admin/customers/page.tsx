import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listAdminCustomers } from "@/lib/shop/dashboard";

export const metadata: Metadata = { title: "Customers" };
export const dynamic = "force-dynamic";

function money(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

export default async function AdminCustomersPage() {
  const actor = await requireAdmin();
  const customers = listAdminCustomers(actor);
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-black tracking-tight text-zinc-950">Customers</h1>
      <p className="admin-muted mt-1 max-w-3xl text-sm">
        Customers derived from order records. This is admin-only data; customer PII is encrypted at rest and never
        exposed publicly.
      </p>
      <div className="admin-card mt-6 overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-900/10 text-xs uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3 text-right">Orders</th>
              <th className="px-4 py-3 text-right">Lifetime value</th>
              <th className="px-4 py-3">Last order</th>
            </tr>
          </thead>
          <tbody>
            {customers.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-zinc-500">No customer orders yet.</td></tr>
            )}
            {customers.map((customer) => (
              <tr key={`${customer.customerEmail}-${customer.currency}`} className="border-b border-zinc-900/5 last:border-0">
                <td className="px-4 py-3 font-bold">{customer.customerName}</td>
                <td className="px-4 py-3">{customer.customerEmail}</td>
                <td className="px-4 py-3 text-right">{customer.orderCount}</td>
                <td className="px-4 py-3 text-right">{money(customer.totalMinor, customer.currency)}</td>
                <td className="px-4 py-3 text-xs">{new Date(customer.lastOrderAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

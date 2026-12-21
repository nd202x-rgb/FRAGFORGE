import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { listAdminOrders } from "@/lib/shop/order-admin";
import type { OrderStatus } from "@/lib/shop/types";

export const metadata: Metadata = { title: "Orders" };
export const dynamic = "force-dynamic";

const STATUSES: OrderStatus[] = [
  "pending",
  "awaiting_payment",
  "paid",
  "confirmed",
  "processing",
  "purchased_from_supplier",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
];

function money(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amountMinor / 100);
}

export default async function AdminOrdersPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireAdmin();
  const searchParams = await props.searchParams;
  const rawStatus = Array.isArray(searchParams.status) ? searchParams.status[0] : searchParams.status;
  const rawQuery = Array.isArray(searchParams.query) ? searchParams.query[0] : searchParams.query;
  const status = STATUSES.includes(rawStatus as OrderStatus) ? (rawStatus as OrderStatus) : undefined;
  const orders = listAdminOrders(actor, { status, query: rawQuery ?? "", limit: 150 });

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Manual fulfillment workflow</p>
          <h2 className="mt-2 text-3xl font-black tracking-tight">Orders</h2>
          <p className="admin-muted mt-2 max-w-3xl text-sm">
            Supplier purchasing stays manual. Fulfillment statuses remain blocked until payment is provider-verified as paid.
          </p>
        </div>
        <form className="flex flex-wrap gap-2" action="/admin/orders">
          <select name="status" defaultValue={status ?? ""} className="admin-select w-52">
            <option value="">All statuses</option>
            {STATUSES.map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
          </select>
          <input name="query" defaultValue={rawQuery ?? ""} className="admin-input w-64" placeholder="Order, customer or email" />
          <button className="admin-button" type="submit">Filter</button>
        </form>
      </div>

      <div className="admin-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-zinc-950/10 bg-zinc-100 text-xs uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/10">
              {orders.map((order) => (
                <tr key={order.orderId} className="hover:bg-zinc-50">
                  <td className="px-4 py-3">
                    <Link href={`/admin/orders/${order.orderNumber}`} className="font-black text-zinc-950 hover:underline">{order.orderNumber}</Link>
                    <p className="admin-muted text-xs">{order.countryCode}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-bold">{order.customerName}</p>
                    <p className="admin-muted text-xs">{order.customerEmail}</p>
                  </td>
                  <td className="px-4 py-3"><span className="admin-chip">{order.status.replaceAll("_", " ")}</span></td>
                  <td className="px-4 py-3"><span className="admin-chip">{order.paymentStatus.replaceAll("_", " ")}</span></td>
                  <td className="px-4 py-3">{order.itemCount}</td>
                  <td className="px-4 py-3 font-black">{money(order.totalMinor, order.currency)}</td>
                  <td className="admin-muted px-4 py-3 text-xs">{order.createdAt}</td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr><td colSpan={7} className="admin-muted px-4 py-12 text-center">No orders match this view.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}

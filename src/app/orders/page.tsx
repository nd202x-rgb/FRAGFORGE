import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StoreShell } from "@/components/shop/StoreShell";
import { getCurrentUser } from "@/lib/auth";
import { listPublicOrdersForUser } from "@/lib/shop/orders";
import type { PublicMoneyDTO } from "@/lib/shop/types";

export const metadata: Metadata = { title: "Orders · FragForge Collectibles" };
export const dynamic = "force-dynamic";

function money(value: PublicMoneyDTO): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: value.currency }).format(value.amountMinor / 100);
}

export default async function OrdersPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/orders");
  const orders = listPublicOrdersForUser(user.id);

  return (
    <StoreShell>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Customer account</p>
            <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">Order history</h1>
          </div>
          <Link href="/shop" className="store-button store-button-secondary">Continue shopping</Link>
        </div>
        {orders.length === 0 ? (
          <div className="store-card p-10 text-center">
            <h2 className="text-3xl font-black text-zinc-950">No orders yet</h2>
            <p className="store-muted mx-auto mt-3 max-w-xl text-sm">Orders you place through secure checkout will appear here with status and tracking updates.</p>
            <Link href="/shop" className="store-button mt-6">Browse collectibles</Link>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => (
              <Link key={order.orderNumber} href={`/orders/${order.orderNumber}`} className="store-card block p-5 transition hover:-translate-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-lg font-black text-zinc-950">{order.orderNumber}</p>
                    <p className="store-muted mt-1 text-sm">{new Date(`${order.createdAt}Z`).toLocaleString()} · {order.itemCount} item{order.itemCount === 1 ? "" : "s"}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black">{money(order.total)}</p>
                    <p className="store-muted mt-1 text-xs font-bold uppercase tracking-wider">{order.status.replaceAll("_", " ")} · payment {order.paymentStatus.replaceAll("_", " ")}</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </StoreShell>
  );
}

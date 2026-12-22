import type { Metadata } from "next";
import Link from "next/link";
import { StoreShell } from "@/components/shop/StoreShell";
import { getCurrentUser } from "@/lib/auth";
import { getPublicOrderForUser } from "@/lib/shop/orders";
import type { PublicMoneyDTO } from "@/lib/shop/types";

export const metadata: Metadata = { title: "Order recorded · FragForge Collectibles" };
export const dynamic = "force-dynamic";

function money(value: PublicMoneyDTO): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: value.currency }).format(value.amountMinor / 100);
}

export default async function CheckoutSuccessPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  const searchParams = await props.searchParams;
  const rawOrder = searchParams.order;
  const orderNumber = Array.isArray(rawOrder) ? rawOrder[0] : rawOrder;
  const order = user && orderNumber ? getPublicOrderForUser(orderNumber, user.id) : null;

  return (
    <StoreShell>
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        {order ? (
          <div className="store-card p-7 sm:p-10">
            <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black uppercase tracking-wider text-emerald-800">Order recorded</span>
            <h1 className="store-heading-serif mt-4 text-4xl font-black text-zinc-950">Thank you — {order.orderNumber}</h1>
            <p className="store-muted mt-3 max-w-2xl text-sm leading-6">
              Your order was saved after server-side cart validation and price recalculation. Payment is not confirmed by this return page: only a signature-verified provider webhook plus server-to-server reconciliation can mark it paid. It remains unfulfilled until that verification and manual supplier purchase are complete.
            </p>
            <div className="mt-7 grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl bg-zinc-100 p-4"><p className="store-label">Status</p><strong>{order.status.replaceAll("_", " ")}</strong></div>
              <div className="rounded-xl bg-zinc-100 p-4"><p className="store-label">Payment</p><strong>{order.paymentStatus.replaceAll("_", " ")}</strong></div>
              <div className="rounded-xl bg-zinc-100 p-4"><p className="store-label">Total</p><strong>{money(order.total)}</strong></div>
            </div>
            <div className="mt-7 border-t border-zinc-950/10 pt-5">
              {order.items.map((item) => (
                <div key={`${item.productSlug}-${item.variantName ?? "base"}`} className="flex justify-between gap-4 py-2 text-sm">
                  <span className="font-bold text-zinc-800">{item.productTitle}{item.variantName ? ` — ${item.variantName}` : ""} × {item.quantity}</span>
                  <span className="font-black">{money(item.lineTotal)}</span>
                </div>
              ))}
            </div>
            {order.paymentStatus !== "paid" && (
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
                Payment is not yet provider-verified. If hosted payment was unavailable or interrupted, open the order and retry payment rather than treating this page as proof of payment.
              </div>
            )}
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={`/orders/${order.orderNumber}`} className="store-button">Track order</Link>
              <Link href="/orders" className="store-button store-button-secondary">Order history</Link>
              <Link href="/shop" className="store-button store-button-secondary">Continue browsing</Link>
            </div>
          </div>
        ) : (
          <div className="store-card p-10 text-center">
            <h1 className="text-3xl font-black text-zinc-950">Order unavailable</h1>
            <p className="store-muted mt-3 text-sm">Sign in with the customer account that created the order, or open it from your order history.</p>
            <Link href="/orders" className="store-button mt-6">View orders</Link>
          </div>
        )}
      </main>
    </StoreShell>
  );
}

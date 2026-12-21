import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StoreShell } from "@/components/shop/StoreShell";
import { PaymentRetryButton } from "@/components/shop/PaymentRetryButton";
import { getCurrentUser } from "@/lib/auth";
import { getPublicOrderForUser } from "@/lib/shop/orders";
import type { PublicMoneyDTO } from "@/lib/shop/types";

export const metadata: Metadata = { title: "Order tracking · FragForge Collectibles" };
export const dynamic = "force-dynamic";

function money(value: PublicMoneyDTO): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: value.currency }).format(value.amountMinor / 100);
}

function date(value: string): string {
  return new Date(`${value.replace(" ", "T")}Z`).toLocaleString();
}

export default async function OrderDetailPage(props: { params: Promise<{ orderNumber: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/orders");
  const { orderNumber } = await props.params;
  const searchParams = await props.searchParams;
  const rawPaymentReason = searchParams.reason;
  const paymentReason = typeof rawPaymentReason === "string" ? rawPaymentReason.slice(0, 180) : null;
  const order = getPublicOrderForUser(orderNumber, user.id);
  if (!order) notFound();

  return (
    <StoreShell>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Order tracking</p>
            <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">{order.orderNumber}</h1>
            <p className="store-muted mt-2 text-sm">Placed {date(order.createdAt)} · destination {order.countryCode}</p>
          </div>
          <Link href="/orders" className="store-button store-button-secondary">All orders</Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1fr_370px]">
          <section className="space-y-6">
            <div className="store-card p-6">
              <h2 className="text-xl font-black">Status timeline</h2>
              <ol className="mt-5 space-y-4 border-l-2 border-zinc-950/10 pl-5">
                {order.statusEvents.map((event, index) => (
                  <li key={`${event.createdAt}-${index}`} className="relative">
                    <span className="absolute -left-[29px] top-1 h-3 w-3 rounded-full border-2 border-white bg-zinc-950 shadow" />
                    <p className="font-black capitalize text-zinc-950">{event.status.replaceAll("_", " ")}</p>
                    <p className="store-muted text-xs">{date(event.createdAt)}</p>
                    {event.note && <p className="store-muted mt-1 text-sm">{event.note}</p>}
                  </li>
                ))}
              </ol>
            </div>

            <div className="store-card p-6">
              <h2 className="text-xl font-black">Tracking</h2>
              {order.shipments.length === 0 ? (
                <p className="store-muted mt-3 text-sm leading-6">
                  Tracking is not available yet. It appears here only after an administrator manually purchases from the supplier and records supplier tracking.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {order.shipments.map((shipment, index) => (
                    <div key={`${shipment.trackingNumber}-${index}`} className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-4">
                      <div className="flex flex-wrap justify-between gap-3">
                        <div>
                          <p className="font-black">{shipment.carrier || "Carrier"}</p>
                          <p className="mt-1 font-mono text-sm text-zinc-700">{shipment.trackingNumber}</p>
                        </div>
                        <span className="h-fit rounded-full bg-zinc-950 px-3 py-1 text-xs font-bold text-white">{shipment.status.replaceAll("_", " ")}</span>
                      </div>
                      {shipment.publicNote && <p className="store-muted mt-3 text-sm">{shipment.publicNote}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <aside className="space-y-6">
            <div className="store-card p-6">
              <h2 className="text-xl font-black">Order summary</h2>
              <div className="mt-4 space-y-3">
                {order.items.map((item) => (
                  <div key={`${item.productSlug}-${item.variantName ?? "base"}`} className="text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="font-bold text-zinc-800">{item.productTitle}{item.variantName ? ` — ${item.variantName}` : ""}</span>
                      <strong>{money(item.lineTotal)}</strong>
                    </div>
                    <p className="store-muted mt-1">Qty {item.quantity} × {money(item.unitPrice)}</p>
                    {item.cancelledAfterRefund && (
                      <p className="mt-1 text-xs font-black uppercase tracking-wider text-amber-800">Cancelled/resolved after partial refund</p>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-5 space-y-2 border-t border-zinc-950/10 pt-4 text-sm">
                <div className="flex justify-between"><span className="store-muted">Subtotal</span><strong>{money(order.subtotal)}</strong></div>
                <div className="flex justify-between"><span className="store-muted">Shipping</span><strong>{money(order.shipping)}</strong></div>
                <div className="flex justify-between text-lg"><span>Total</span><strong>{money(order.total)}</strong></div>
              </div>
            </div>

            <div className="store-card p-6">
              <h2 className="text-xl font-black">Payment</h2>
              <p className="mt-3 text-sm font-black uppercase tracking-wider text-zinc-700">{order.paymentStatus.replaceAll("_", " ")}</p>
              {order.paymentStatus === "paid" ? (
                <p className="store-muted mt-3 text-sm">Payment was marked paid only after payment-provider verification.</p>
              ) : (
                <>
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
                    This order cannot be fulfilled until payment is verified by the payment provider. If provider checkout is not yet approved/configured, the payment action below fails closed with an explicit explanation.
                    {paymentReason && <span className="mt-2 block">Last payment-checkout state: {paymentReason}</span>}
                  </div>
                  {["unpaid", "pending", "failed", "expired"].includes(order.paymentStatus) && <PaymentRetryButton orderNumber={order.orderNumber} />}
                </>
              )}
              {order.importDutyNotice && <p className="store-muted mt-4 text-xs leading-5">{order.importDutyNotice}</p>}
            </div>
          </aside>
        </div>
      </main>
    </StoreShell>
  );
}

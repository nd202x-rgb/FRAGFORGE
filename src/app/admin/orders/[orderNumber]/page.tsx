import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminOrderClient } from "@/components/admin/AdminOrderClient";
import { requireAdmin } from "@/lib/auth";
import { getAdminOrderDetail } from "@/lib/shop/order-admin";

export const metadata: Metadata = { title: "Order detail" };
export const dynamic = "force-dynamic";

function money(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amountMinor / 100);
}

export default async function AdminOrderDetailPage(props: { params: Promise<{ orderNumber: string }> }) {
  const actor = await requireAdmin();
  const { orderNumber } = await props.params;
  const order = getAdminOrderDetail(orderNumber, actor);
  if (!order) notFound();

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Order operations</p>
          <h2 className="mt-2 text-3xl font-black tracking-tight">{order.orderNumber}</h2>
          <p className="admin-muted mt-2 text-sm">Created {order.createdAt} · {order.countryCode} · payment {order.paymentStatus.replaceAll("_", " ")}</p>
        </div>
        <Link href="/admin/orders" className="admin-button admin-button-secondary">All orders</Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[390px_1fr]">
        <aside className="space-y-6">
          <section className="admin-card p-5">
            <h3 className="text-xl font-black">Customer</h3>
            <p className="mt-3 font-bold">{order.customerName}</p>
            <p className="admin-muted text-sm">{order.customerEmail}</p>
            {order.shippingAddress && (
              <div className="mt-4 rounded-xl border border-zinc-950/10 bg-zinc-50 p-4 text-sm leading-6">
                <p className="admin-label">Shipping address — private</p>
                <p className="font-bold">{order.shippingAddress.fullName}</p>
                <p>{order.shippingAddress.line1}</p>
                {order.shippingAddress.line2 && <p>{order.shippingAddress.line2}</p>}
                <p>{order.shippingAddress.city}{order.shippingAddress.region ? `, ${order.shippingAddress.region}` : ""} {order.shippingAddress.postalCode}</p>
                <p>{order.shippingAddress.countryCode}</p>
                {order.shippingAddress.phone && <p>{order.shippingAddress.phone}</p>}
              </div>
            )}
          </section>

          <section className="admin-card p-5">
            <h3 className="text-xl font-black">Public order totals</h3>
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between"><span className="admin-muted">Subtotal</span><strong>{money(order.subtotalMinor, order.currency)}</strong></div>
              <div className="flex justify-between"><span className="admin-muted">Customer shipping</span><strong>{money(order.shippingMinor, order.currency)}</strong></div>
              <div className="flex justify-between"><span className="admin-muted">Tax</span><strong>{money(order.taxMinor, order.currency)}</strong></div>
              <div className="flex justify-between text-lg"><span>Total</span><strong>{money(order.totalMinor, order.currency)}</strong></div>
            </div>
          </section>

          <section className="admin-card p-5">
            <h3 className="text-xl font-black">Payments</h3>
            <div className="mt-4 space-y-3">
              {order.payments.map((payment) => (
                <div key={payment.paymentId} className="rounded-xl bg-zinc-100 p-3 text-sm">
                  <div className="flex justify-between gap-3"><strong>{payment.provider}</strong><span className="admin-chip">{payment.status}</span></div>
                  <p className="admin-muted mt-1 text-xs">
                    {money(payment.amountMinor, payment.currency)} · {payment.status === "disabled" ? "disabled/no provider capture" : payment.liveMode ? "live mode" : "test mode"}
                  </p>
                  {payment.reconciliationState === "provider_processing" && (
                    <p className="mt-2 rounded-lg border border-sky-300 bg-sky-50 p-2 text-xs font-bold text-sky-950">
                      Provider payment is still processing. Stock remains reserved and fulfillment/replacement checkout is blocked until a terminal verified outcome.
                    </p>
                  )}
                  {payment.reconciliationState === "late_capture_stock_review" && (
                    <p className="mt-2 rounded-lg border border-rose-300 bg-rose-50 p-2 text-xs font-bold text-rose-950">
                      Captured payment is quarantined because finite supplier stock could not be revalidated. Fulfillment is blocked pending manual reconciliation/refund or stock resolution.
                    </p>
                  )}
                  {payment.reconciliationState === "duplicate_capture_review" && (
                    <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs font-bold text-amber-950">
                      Duplicate capture quarantined. Fulfillment is blocked until the duplicate is refunded/reconciled with the provider.
                    </p>
                  )}
                  {payment.reconciliationState === "duplicate_capture_refunded" && (
                    <p className="mt-2 rounded-lg border border-emerald-300 bg-emerald-50 p-2 text-xs font-bold text-emerald-950">
                      Duplicate capture fully refunded and provider-reconciled.
                    </p>
                  )}
                  {payment.providerPaymentId && <p className="mt-1 break-all font-mono text-xs">{payment.providerPaymentId}</p>}
                </div>
              ))}
            </div>
          </section>

          {order.refundResolutions.length > 0 && (
            <section className="admin-card p-5">
              <h3 className="text-xl font-black">Partial-refund resolutions</h3>
              <div className="mt-4 space-y-3 text-sm">
                {order.refundResolutions.map((resolution) => (
                  <div key={resolution.resolutionId} className="rounded-xl bg-zinc-100 p-3">
                    <div className="flex justify-between gap-3">
                      <strong>{resolution.resolutionType === "cancel_items" ? "Items cancelled/resolved" : "Fulfillment continued"}</strong>
                      <span className="admin-chip">{money(resolution.refundedMinorCovered, order.currency)}</span>
                    </div>
                    <p className="admin-muted mt-1 text-xs">{resolution.createdAt}</p>
                    <p className="mt-2 font-semibold">{resolution.reason}</p>
                    {resolution.cancelledItemIds.length > 0 && (
                      <p className="admin-muted mt-1 text-xs">Item ids: {resolution.cancelledItemIds.join(", ")}</p>
                    )}
                    {resolution.note && <p className="admin-muted mt-1 text-xs">{resolution.note}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="admin-card p-5">
            <h3 className="text-xl font-black">Status events</h3>
            <ol className="mt-4 space-y-3 text-sm">
              {order.statusEvents.map((event, index) => (
                <li key={`${event.createdAt}-${index}`}>
                  <strong>{event.status.replaceAll("_", " ")}</strong>
                  <p className="admin-muted text-xs">{event.createdAt} · {event.actorType}</p>
                  {event.note && <p className="admin-muted mt-1">{event.note}</p>}
                </li>
              ))}
            </ol>
          </section>
        </aside>

        <div className="space-y-6">
          <section className="admin-card p-5">
            <h3 className="text-xl font-black">Items</h3>
            <div className="mt-4 divide-y divide-zinc-950/10">
              {order.items.map((item) => (
                <div key={item.orderItemId} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-black">{item.productTitle}{item.variantName ? ` — ${item.variantName}` : ""}</p>
                    <p className="admin-muted text-xs">{item.sku ?? item.productSlug} × {item.quantity}</p>
                  </div>
                  <strong>{money(item.publicLineTotalMinor, order.currency)}</strong>
                </div>
              ))}
            </div>
          </section>
          <AdminOrderClient order={JSON.parse(JSON.stringify(order)) as typeof order} />
        </div>
      </div>
    </main>
  );
}

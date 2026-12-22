"use client";

import { useState, type FormEvent } from "react";

interface AdminOrderClientModel {
  orderId: number;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  items: Array<{ orderItemId: number; productTitle: string; variantName: string | null; quantity: number }>;
  supplierOrders: Array<{
    supplierOrderId: number;
    orderItemId: number | null;
    supplierName: string | null;
    supplierProductUrl: string;
    supplierOrderNumber: string | null;
    purchaseCostMinor: number | null;
    supplierShippingCostMinor: number | null;
    supplierCurrency: string | null;
    status: string;
    adminApproved: boolean;
    trackingNumber: string | null;
    carrier: string | null;
    notes: string;
  }>;
  shipments: Array<{
    shipmentId: number;
    orderItemId: number | null;
    supplierOrderId: number | null;
    carrier: string;
    trackingNumber: string;
    status: string;
    publicNote: string;
    privateNote: string;
  }>;
}

const ORDER_STATUSES = [
  "pending",
  "awaiting_payment",
  "confirmed",
  "processing",
  "purchased_from_supplier",
  "shipped",
  "delivered",
  "cancelled",
] as const;
const SUPPLIER_STATUSES = [
  "not_purchased",
  "approved_for_purchase",
  "purchased",
  "shipped_by_supplier",
  "delivered",
  "cancelled",
  "problem",
] as const;
const SHIPMENT_STATUSES = ["pending", "in_transit", "out_for_delivery", "delivered", "exception", "returned"] as const;

function money(amountMinor: number | null, currency: string | null): string {
  if (amountMinor === null || !currency) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amountMinor / 100);
}

async function parseResponse(response: Response): Promise<void> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Admin operation failed");
}

export function AdminOrderClient({ order }: { order: AdminOrderClientModel }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resolutionType, setResolutionType] = useState<"continue_fulfillment" | "cancel_items">("continue_fulfillment");
  const paid = order.paymentStatus === "paid";
  const partiallyRefunded = order.paymentStatus === "partially_refunded";
  const cancellablePayment = ["unpaid", "pending", "failed", "expired"].includes(order.paymentStatus);
  const selectableOrderStatuses = ORDER_STATUSES.filter((status) => status !== "cancelled" || cancellablePayment);

  const run = async (key: string, operation: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      await operation();
      setMessage("Saved. Reloading latest server state…");
      window.setTimeout(() => window.location.reload(), 500);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Admin operation failed");
    } finally {
      setBusy(null);
    }
  };

  const submitStatus = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run("status", async () => {
      await parseResponse(
        await fetch(`/api/admin/orders/${order.orderId}/transitions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: form.get("status"), note: form.get("note") }),
        }),
      );
    });
  };

  const initiateRefund = () => {
    void run("refund", async () => {
      await parseResponse(
        await fetch(`/api/admin/orders/${order.orderId}/refund`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reason: "admin-initiated refund" }),
        }),
      );
    });
  };

  const submitRefundResolution = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selectedResolutionType = String(form.get("resolutionType") ?? "continue_fulfillment");
    const cancelledItemIds = selectedResolutionType === "cancel_items"
      ? form.getAll("cancelledItemIds").map((value) => Number.parseInt(String(value), 10)).filter(Number.isSafeInteger)
      : [];
    void run("refund-resolution", async () => {
      await parseResponse(
        await fetch(`/api/admin/orders/${order.orderId}/refund-resolution`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resolutionType: selectedResolutionType,
            cancelledItemIds,
            reason: String(form.get("resolutionReason") ?? ""),
            note: String(form.get("resolutionNote") ?? ""),
          }),
        }),
      );
    });
  };

  const submitSupplier = (event: FormEvent<HTMLFormElement>, supplierOrderId: number) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(`supplier-${supplierOrderId}`, async () => {
      await parseResponse(
        await fetch(`/api/admin/supplier-orders/${supplierOrderId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            supplierOrderNumber: String(form.get("supplierOrderNumber") ?? ""),
            trackingNumber: String(form.get("trackingNumber") ?? ""),
            carrier: String(form.get("carrier") ?? ""),
            status: form.get("status"),
            notes: String(form.get("notes") ?? ""),
            adminApproved: form.get("adminApproved") === "on",
          }),
        }),
      );
    });
  };

  const submitShipment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const supplierOrderRaw = String(form.get("supplierOrderId") ?? "");
    void run("shipment", async () => {
      await parseResponse(
        await fetch("/api/admin/shipments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            orderId: order.orderId,
            shipmentId: form.get("shipmentId") ? Number.parseInt(String(form.get("shipmentId")), 10) : undefined,
            orderItemId: form.get("orderItemId") ? Number.parseInt(String(form.get("orderItemId")), 10) : null,
            supplierOrderId: supplierOrderRaw ? Number.parseInt(supplierOrderRaw, 10) : null,
            carrier: form.get("carrier"),
            trackingNumber: form.get("trackingNumber"),
            status: form.get("shipmentStatus"),
            publicNote: String(form.get("publicNote") ?? ""),
            privateNote: String(form.get("privateNote") ?? ""),
          }),
        }),
      );
    });
  };

  return (
    <div className="space-y-6">
      {!paid && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
          Payment is {order.paymentStatus.replaceAll("_", " ")}. {partiallyRefunded ? "Fulfillment can use positive net captured money only after recording an explicit partial-refund resolution below." : "Supplier purchase and fulfillment transitions are blocked until a payment-provider webhook is verified and reconciled."} Never mark paid manually.
        </div>
      )}
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-800">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-800">{message}</div>}

      <section className="admin-card p-5">
        <h3 className="text-xl font-black">Order status transition</h3>
        <p className="admin-muted mt-1 text-sm">Every transition is validated server-side and queues a deduplicated customer update email.</p>
        {paid && (
          <div className="admin-muted mt-3 rounded-xl bg-zinc-50 p-3 text-sm">
            <p>
              Cancellation is hidden while payment remains captured. Refund through the payment provider first; verified refund reconciliation is required before the order lifecycle can close.
            </p>
            <button
              type="button"
              className="admin-button admin-button-secondary mt-3"
              disabled={busy === "refund"}
              onClick={initiateRefund}
            >
              {busy === "refund" ? "Contacting provider…" : "Initiate full provider refund"}
            </button>
            <p className="mt-2 text-xs">This does not mark the order refunded locally; only a signed webhook plus server-to-server refund reconciliation can do that.</p>
          </div>
        )}
        {partiallyRefunded && (
          <form onSubmit={submitRefundResolution} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <h4 className="font-black text-amber-950">Resolve partial refund before fulfillment</h4>
            <p className="mt-1 text-xs font-semibold leading-5 text-amber-900">
              This records the operational decision and exact items cancelled/resolved. It does not change provider refund accounting; another refund automatically invalidates the resolution.
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-[220px_1fr]">
              <select
                name="resolutionType"
                className="admin-select"
                value={resolutionType}
                onChange={(event) => setResolutionType(event.target.value === "cancel_items" ? "cancel_items" : "continue_fulfillment")}
              >
                <option value="continue_fulfillment">Continue fulfillment with positive net payment</option>
                <option value="cancel_items">Cancel/resolve selected items</option>
              </select>
              <input name="resolutionReason" required minLength={3} maxLength={500} className="admin-input" placeholder="Customer-safe refund/fulfillment reason" />
            </div>
            {resolutionType === "cancel_items" && (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {order.items.map((item) => (
                  <label key={item.orderItemId} className="flex items-center gap-2 rounded-lg bg-white/70 px-3 py-2 text-sm font-semibold">
                    <input type="checkbox" name="cancelledItemIds" value={item.orderItemId} />
                    {item.productTitle}{item.variantName ? ` — ${item.variantName}` : ""} × {item.quantity}
                  </label>
                ))}
              </div>
            )}
            <textarea name="resolutionNote" maxLength={2000} className="admin-input mt-3 min-h-20" placeholder="Internal/customer-safe resolution note" />
            <button type="submit" className="admin-button mt-3" disabled={busy === "refund-resolution"}>
              {busy === "refund-resolution" ? "Saving…" : "Save refund resolution"}
            </button>
          </form>
        )}
        <form onSubmit={submitStatus} className="mt-4 grid gap-3 md:grid-cols-[240px_1fr_auto]">
          <select name="status" defaultValue="" required className="admin-select">
            <option value="" disabled>Select next status</option>
            {selectableOrderStatuses.filter((status) => status !== order.status).map((status) => (
              <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
            ))}
          </select>
          <input name="note" className="admin-input" placeholder="Customer-safe note (optional)" maxLength={2000} />
          <button className="admin-button" disabled={busy === "status"} type="submit">Update status</button>
        </form>
      </section>

      <section className="admin-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-black">Manual supplier purchase checklist</h3>
            <p className="admin-muted mt-1 max-w-3xl text-sm">
              Open the supplier URL yourself, purchase only after verified customer payment, enter the customer address at the supplier checkout, then record the supplier order and tracking here. This system never auto-purchases.
            </p>
          </div>
          <span className="admin-chip">private supplier economics</span>
        </div>
        <div className="mt-5 space-y-5">
          {order.supplierOrders.map((supplierOrder) => {
            const item = order.items.find((candidate) => candidate.orderItemId === supplierOrder.orderItemId);
            return (
              <form key={supplierOrder.supplierOrderId} onSubmit={(event) => submitSupplier(event, supplierOrder.supplierOrderId)} className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-4">
                <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
                  <div>
                    <p className="font-black">{item?.productTitle ?? "Order item"}{item?.variantName ? ` — ${item.variantName}` : ""} × {item?.quantity ?? "?"}</p>
                    <a href={supplierOrder.supplierProductUrl} target="_blank" rel="noreferrer" className="mt-1 block break-all text-sm font-semibold text-blue-700 underline">
                      {supplierOrder.supplierProductUrl}
                    </a>
                    <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                      <p><span className="admin-muted">Supplier item cost:</span> <strong>{money(supplierOrder.purchaseCostMinor, supplierOrder.supplierCurrency)}</strong></p>
                      <p><span className="admin-muted">Supplier shipping:</span> <strong>{money(supplierOrder.supplierShippingCostMinor, supplierOrder.supplierCurrency)}</strong></p>
                    </div>
                  </div>
                  <div className="text-sm">
                    <p><span className="admin-muted">Supplier:</span> <strong>{supplierOrder.supplierName ?? "Unknown"}</strong></p>
                    <p className="mt-1"><span className="admin-muted">Current state:</span> <strong>{supplierOrder.status.replaceAll("_", " ")}</strong></p>
                    <label className="mt-3 flex items-center gap-2 text-sm font-bold">
                      <input type="checkbox" name="adminApproved" defaultChecked={supplierOrder.adminApproved} /> Admin approved purchase
                    </label>
                  </div>
                </div>
                <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="admin-label">Supplier order number</label>
                    <input name="supplierOrderNumber" className="admin-input" defaultValue={supplierOrder.supplierOrderNumber ?? ""} />
                  </div>
                  <div>
                    <label className="admin-label">Supplier status</label>
                    <select name="status" className="admin-select" defaultValue={supplierOrder.status}>
                      {SUPPLIER_STATUSES.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="admin-label">Tracking number</label>
                    <input name="trackingNumber" className="admin-input" defaultValue={supplierOrder.trackingNumber ?? ""} />
                  </div>
                  <div>
                    <label className="admin-label">Carrier</label>
                    <input name="carrier" className="admin-input" defaultValue={supplierOrder.carrier ?? ""} />
                  </div>
                </div>
                <div className="mt-3">
                  <label className="admin-label">Private notes</label>
                  <textarea name="notes" className="admin-textarea" rows={2} defaultValue={supplierOrder.notes} />
                </div>
                <button type="submit" className="admin-button mt-3" disabled={busy === `supplier-${supplierOrder.supplierOrderId}`}>Save supplier purchase facts</button>
              </form>
            );
          })}
        </div>
      </section>

      <section className="admin-card p-5">
        <h3 className="text-xl font-black">Customer tracking update</h3>
        <p className="admin-muted mt-1 text-sm">Creates or corrects customer-visible tracking and queues a deduplicated tracking email. Private notes remain admin-only.</p>
        <form onSubmit={submitShipment} className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="admin-label">Supplier order</label>
            <select name="supplierOrderId" className="admin-select" defaultValue="">
              <option value="">Whole order</option>
              {order.supplierOrders.map((supplierOrder) => (
                <option key={supplierOrder.supplierOrderId} value={supplierOrder.supplierOrderId}>#{supplierOrder.supplierOrderId}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="admin-label">Carrier</label>
            <input name="carrier" required className="admin-input" placeholder="Carrier" />
          </div>
          <div>
            <label className="admin-label">Tracking number</label>
            <input name="trackingNumber" required minLength={3} className="admin-input" placeholder="Tracking number" />
          </div>
          <div>
            <label className="admin-label">Shipment state</label>
            <select name="shipmentStatus" className="admin-select" defaultValue="in_transit">
              {SHIPMENT_STATUSES.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="admin-label">Public note</label>
            <input name="publicNote" className="admin-input" maxLength={1000} />
          </div>
          <div className="md:col-span-2">
            <label className="admin-label">Private note</label>
            <input name="privateNote" className="admin-input" maxLength={2000} />
          </div>
          <div className="md:col-span-2 lg:col-span-4">
            <button type="submit" className="admin-button" disabled={busy === "shipment"}>Publish tracking update</button>
          </div>
        </form>

        {order.shipments.length > 0 && (
          <div className="mt-5 space-y-4 border-t border-zinc-950/10 pt-5">
            <h4 className="font-black">Existing tracking entries</h4>
            {order.shipments.map((shipment) => (
              <form key={shipment.shipmentId} onSubmit={submitShipment} className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3 md:grid-cols-2 lg:grid-cols-4">
                <input type="hidden" name="shipmentId" value={shipment.shipmentId} />
                <input type="hidden" name="orderItemId" value={shipment.orderItemId ?? ""} />
                <input type="hidden" name="supplierOrderId" value={shipment.supplierOrderId ?? ""} />
                <div>
                  <label className="admin-label">Carrier — entry #{shipment.shipmentId}</label>
                  <input name="carrier" required className="admin-input" defaultValue={shipment.carrier} />
                </div>
                <div>
                  <label className="admin-label">Tracking number</label>
                  <input name="trackingNumber" required minLength={3} className="admin-input" defaultValue={shipment.trackingNumber} />
                </div>
                <div>
                  <label className="admin-label">Shipment state</label>
                  <select name="shipmentStatus" className="admin-select" defaultValue={shipment.status}>
                    {SHIPMENT_STATUSES.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
                  </select>
                </div>
                <div className="flex items-end">
                  <button type="submit" className="admin-button" disabled={busy === "shipment"}>Save correction</button>
                </div>
                <div className="md:col-span-2">
                  <label className="admin-label">Public note</label>
                  <input name="publicNote" className="admin-input" maxLength={1000} defaultValue={shipment.publicNote} />
                </div>
                <div className="md:col-span-2">
                  <label className="admin-label">Private note</label>
                  <input name="privateNote" className="admin-input" maxLength={2000} defaultValue={shipment.privateNote} />
                </div>
              </form>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

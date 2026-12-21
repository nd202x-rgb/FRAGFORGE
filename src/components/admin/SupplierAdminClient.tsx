"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface SupplierRecord {
  id: number;
  name: string;
  supplierType: string;
  url: string | null;
  notes: string;
  isActive: boolean;
  productCount: number;
  supplyRecordCount: number;
  updatedAt: string;
}

interface SupplyRecord {
  id: number;
  productId: number;
  productTitle: string;
  productStatus: string;
  variantId: number | null;
  supplierId: number;
  supplierName: string;
  supplierProductUrl: string;
  supplierItemId: string | null;
  costMinor: number;
  shippingCostMinor: number;
  otherCostMinor: number;
  costCurrency: string;
  availabilityState: string;
  stockQuantity: number | null;
  shipsTo: string[];
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  verifiedAt: string | null;
  verificationNotes: string;
  lastCheckedAt: string | null;
  updatedAt: string;
}

interface Destination {
  id: number;
  supplyId: number;
  countryCode: string;
  shippingCostMinor: number | null;
  currency: string | null;
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  verifiedAt: string | null;
  notes: string;
  factSource: "inherited" | "custom";
}

function decimal(minor: number | null): string {
  return minor === null ? "" : (minor / 100).toFixed(2);
}

function moneyToMinor(value: FormDataEntryValue | null): number {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error(`Invalid money amount: ${raw}`);
  const [whole, fraction = ""] = raw.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function optionalInteger(value: FormDataEntryValue | null): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid non-negative integer: ${raw}`);
  return parsed;
}

function text(value: FormDataEntryValue | null): string {
  return String(value ?? "").trim();
}

async function readResponse(response: Response): Promise<void> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
}

function SupplierEditor({ supplier }: { supplier: SupplierRecord }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch(`/api/admin/suppliers/${supplier.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: text(form.get("name")),
          supplierType: text(form.get("supplierType")),
          url: text(form.get("url")) || null,
          notes: text(form.get("notes")),
          isActive: form.get("isActive") === "on",
        }),
      });
      await readResponse(response);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Supplier update failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap gap-2"><span className="admin-chip">{supplier.supplierType}</span><span className="admin-chip">{supplier.isActive ? "active" : "inactive"}</span></div>
          <h3 className="mt-2 text-lg font-black">{supplier.name}</h3>
          <p className="admin-muted text-sm">{supplier.productCount} products · {supplier.supplyRecordCount} supply records · updated {new Date(supplier.updatedAt).toLocaleString()}</p>
          {supplier.url && <p className="admin-muted mt-1 break-all text-xs">{supplier.url}</p>}
        </div>
        <button type="button" className="admin-button admin-button-secondary" onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Edit supplier"}</button>
      </div>
      {error && <p className="mt-3 rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-700">{error}</p>}
      {open && (
        <form onSubmit={submit} className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 md:grid-cols-2">
          <label><span className="admin-label">Name</span><input required name="name" defaultValue={supplier.name} className="admin-input" /></label>
          <label><span className="admin-label">Type</span><select name="supplierType" defaultValue={supplier.supplierType} className="admin-select"><option value="manual">manual</option><option value="aliexpress">aliexpress</option><option value="other">other</option></select></label>
          <label className="md:col-span-2"><span className="admin-label">Supplier URL</span><input name="url" defaultValue={supplier.url ?? ""} className="admin-input" /></label>
          <label className="md:col-span-2"><span className="admin-label">Notes</span><textarea name="notes" defaultValue={supplier.notes} rows={3} className="admin-textarea" /></label>
          <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" name="isActive" defaultChecked={supplier.isActive} /> Active supplier</label>
          <button disabled={busy} className="admin-button md:justify-self-end">{busy ? "Saving…" : "Save supplier"}</button>
        </form>
      )}
    </div>
  );
}

function DestinationManager({ supplyId, currency }: { supplyId: number; currency: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [editing, setEditing] = useState<Destination | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/supply/${supplyId}/destinations`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not load destinations");
      setDestinations(body.data ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load destinations");
    } finally {
      setLoading(false);
    }
  }

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next) await load();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError(null);
    try {
      const form = new FormData(formElement);
      const countryCode = editing?.countryCode ?? text(form.get("countryCode")).toUpperCase();
      const payload = {
        countryCode,
        shippingCostMinor: text(form.get("shipping")) ? moneyToMinor(form.get("shipping")) : null,
        currency: text(form.get("currency")) || currency,
        deliveryMinDays: optionalInteger(form.get("minDays")),
        deliveryMaxDays: optionalInteger(form.get("maxDays")),
        notes: text(form.get("notes")),
        verified: true,
      };
      const response = await fetch(
        editing ? `/api/admin/supply/${supplyId}/destinations/${editing.countryCode}` : `/api/admin/supply/${supplyId}/destinations`,
        { method: editing ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
      );
      await readResponse(response);
      formElement.reset();
      setEditing(null);
      await load();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Destination save failed");
    }
  }

  async function remove(countryCode: string) {
    if (!window.confirm(`Remove verified destination ${countryCode}?`)) return;
    setError(null);
    try {
      const response = await fetch(`/api/admin/supply/${supplyId}/destinations/${countryCode}`, { method: "DELETE" });
      await readResponse(response);
      await load();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Destination removal failed");
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-black">Destination delivery estimates</h4>
        <button type="button" onClick={toggle} className="admin-button admin-button-secondary">{open ? "Close" : "Manage destinations"}</button>
      </div>
      {error && <p className="mt-3 rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-700">{error}</p>}
      {open && (
        <div className="mt-3 space-y-3">
          {loading ? <p className="admin-muted text-sm">Loading…</p> : destinations.length === 0 ? <p className="admin-muted text-sm">No verified destination rows. Countries without rows fail closed.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead><tr className="text-xs uppercase tracking-wide text-zinc-500"><th className="py-1">Country</th><th>Shipping</th><th>Delivery</th><th>Verified</th><th>Notes</th><th /></tr></thead>
                <tbody>
                  {destinations.map((destination) => (
                    <tr key={destination.id} className="border-t border-zinc-200">
                      <td className="py-2 font-bold">{destination.countryCode}</td>
                      <td>{destination.shippingCostMinor === null ? "unverified" : `${decimal(destination.shippingCostMinor)} ${destination.currency ?? currency}`}</td>
                      <td>{destination.deliveryMinDays ?? "?"}–{destination.deliveryMaxDays ?? "?"} days</td>
                      <td>{destination.verifiedAt ? new Date(destination.verifiedAt).toLocaleDateString() : "unverified"} · {destination.factSource}</td>
                      <td className="max-w-xs truncate">{destination.notes}</td>
                      <td className="space-x-2 text-right">
                        <button type="button" className="font-bold underline" onClick={() => setEditing(destination)}>Edit</button>
                        <button type="button" className="font-bold text-rose-700 underline" onClick={() => remove(destination.countryCode)}>Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form key={editing?.countryCode ?? "new"} onSubmit={submit} className="grid gap-3 rounded-xl bg-white p-3 md:grid-cols-6">
            <label><span className="admin-label">Country</span><input required readOnly={Boolean(editing)} name="countryCode" defaultValue={editing?.countryCode ?? ""} maxLength={2} className="admin-input" placeholder="LK" /></label>
            <label><span className="admin-label">Shipping</span><input required name="shipping" defaultValue={decimal(editing?.shippingCostMinor ?? null)} className="admin-input" placeholder="4.50" /></label>
            <label><span className="admin-label">Currency</span><input required name="currency" defaultValue={editing?.currency ?? currency} maxLength={3} className="admin-input" /></label>
            <label><span className="admin-label">Min days</span><input name="minDays" defaultValue={editing?.deliveryMinDays ?? ""} inputMode="numeric" className="admin-input" /></label>
            <label><span className="admin-label">Max days</span><input name="maxDays" defaultValue={editing?.deliveryMaxDays ?? ""} inputMode="numeric" className="admin-input" /></label>
            <label><span className="admin-label">Evidence notes</span><input name="notes" defaultValue={editing?.notes ?? ""} className="admin-input" /></label>
            <div className="flex gap-2 md:col-span-6">
              <button className="admin-button">{editing ? "Save destination" : "Add verified destination"}</button>
              {editing && <button type="button" className="admin-button admin-button-secondary" onClick={() => setEditing(null)}>Cancel edit</button>}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function SupplyEditor({ supply, initiallyOpen }: { supply: SupplyRecord; initiallyOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(initiallyOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch(`/api/admin/supply/${supply.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          supplierProductUrl: text(form.get("supplierProductUrl")),
          supplierItemId: text(form.get("supplierItemId")) || null,
          costMinor: moneyToMinor(form.get("cost")),
          shippingCostMinor: moneyToMinor(form.get("shipping")),
          otherCostMinor: moneyToMinor(form.get("otherCost")),
          costCurrency: text(form.get("costCurrency")).toUpperCase(),
          availabilityState: text(form.get("availabilityState")),
          stockQuantity: optionalInteger(form.get("stockQuantity")),
          shipsTo: text(form.get("shipsTo")).split(/[\s,]+/).map((entry) => entry.toUpperCase()).filter((entry) => /^[A-Z]{2}$/.test(entry)),
          deliveryMinDays: optionalInteger(form.get("deliveryMinDays")),
          deliveryMaxDays: optionalInteger(form.get("deliveryMaxDays")),
          verificationNotes: text(form.get("verificationNotes")),
          markVerified: form.get("markVerified") === "on",
        }),
      });
      await readResponse(response);
      setSaved(true);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Supply update failed");
    } finally {
      setBusy(false);
    }
  }

  async function createVariantSupply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const form = new FormData(formElement);
      const variantId = optionalInteger(form.get("variantId"));
      if (!variantId) throw new Error("Enter the numeric variant id shown on the admin product detail page");
      const response = await fetch("/api/admin/supply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          productId: supply.productId,
          supplierId: supply.supplierId,
          variantId,
          supplierProductUrl: supply.supplierProductUrl,
          supplierItemId: supply.supplierItemId,
          costMinor: supply.costMinor,
          shippingCostMinor: supply.shippingCostMinor,
          otherCostMinor: supply.otherCostMinor,
          costCurrency: supply.costCurrency,
          availabilityState: supply.availabilityState,
          stockQuantity: supply.stockQuantity,
          shipsTo: supply.shipsTo,
          deliveryMinDays: supply.deliveryMinDays,
          deliveryMaxDays: supply.deliveryMaxDays,
          verificationNotes: `Exact variant supply row created from supply #${supply.id}; administrator must edit and verify SKU-specific economics before use.`,
          markVerified: false,
        }),
      });
      await readResponse(response);
      formElement.reset();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Variant supply creation failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`admin-card p-5 ${initiallyOpen ? "ring-2 ring-zinc-950" : ""}`}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap gap-2"><span className="admin-chip">supply #{supply.id}</span><span className="admin-chip">{supply.productStatus.replaceAll("_", " ")}</span><span className="admin-chip">{supply.availabilityState.replaceAll("_", " ")}</span></div>
          <h3 className="mt-2 text-xl font-black">{supply.productTitle}</h3>
          <p className="admin-muted text-sm">{supply.supplierName} · product #{supply.productId}{supply.variantId ? ` · variant #${supply.variantId}` : " · generic/base variant"} · last checked {supply.lastCheckedAt ? new Date(supply.lastCheckedAt).toLocaleString() : "never"}</p>
        </div>
        <button type="button" onClick={() => setOpen((value) => !value)} className="admin-button admin-button-secondary">{open ? "Close editor" : "Edit supply facts"}</button>
      </div>
      <div className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
        <div><span className="font-bold text-zinc-500">Cost</span><br />{decimal(supply.costMinor)} {supply.costCurrency}</div>
        <div><span className="font-bold text-zinc-500">Supplier shipping</span><br />{decimal(supply.shippingCostMinor)} {supply.costCurrency}</div>
        <div><span className="font-bold text-zinc-500">Other cost</span><br />{decimal(supply.otherCostMinor)} {supply.costCurrency}</div>
        <div><span className="font-bold text-zinc-500">Delivery</span><br />{supply.deliveryMinDays ?? "?"}–{supply.deliveryMaxDays ?? "?"} days</div>
      </div>
      {error && <p className="mt-3 rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-700">{error}</p>}
      {saved && <p className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm font-semibold text-emerald-700">Supply facts saved and audit-logged.</p>}
      {open && (
        <form onSubmit={submit} className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 md:grid-cols-2 lg:grid-cols-4">
          <label className="md:col-span-2 lg:col-span-3"><span className="admin-label">Supplier product URL</span><input required name="supplierProductUrl" defaultValue={supply.supplierProductUrl} className="admin-input" /></label>
          <label><span className="admin-label">Supplier item id</span><input name="supplierItemId" defaultValue={supply.supplierItemId ?? ""} className="admin-input" /></label>
          <label><span className="admin-label">Buying cost</span><input required name="cost" defaultValue={decimal(supply.costMinor)} className="admin-input" /></label>
          <label><span className="admin-label">Shipping cost</span><input required name="shipping" defaultValue={decimal(supply.shippingCostMinor)} className="admin-input" /></label>
          <label><span className="admin-label">Other cost</span><input name="otherCost" defaultValue={decimal(supply.otherCostMinor)} className="admin-input" /></label>
          <label><span className="admin-label">Currency</span><input required name="costCurrency" defaultValue={supply.costCurrency} maxLength={3} className="admin-input" /></label>
          <label><span className="admin-label">Availability</span><select name="availabilityState" defaultValue={supply.availabilityState} className="admin-select"><option value="unknown">unknown</option><option value="available">available</option><option value="low_stock">low stock</option><option value="out_of_stock">out of stock</option><option value="discontinued">discontinued</option></select></label>
          <label><span className="admin-label">Stock quantity</span><input name="stockQuantity" defaultValue={supply.stockQuantity ?? ""} inputMode="numeric" className="admin-input" /></label>
          <label><span className="admin-label">Delivery min days</span><input name="deliveryMinDays" defaultValue={supply.deliveryMinDays ?? ""} inputMode="numeric" className="admin-input" /></label>
          <label><span className="admin-label">Delivery max days</span><input name="deliveryMaxDays" defaultValue={supply.deliveryMaxDays ?? ""} inputMode="numeric" className="admin-input" /></label>
          <label className="md:col-span-2 lg:col-span-4"><span className="admin-label">Verified ship-to countries (rows are synchronized)</span><input name="shipsTo" defaultValue={supply.shipsTo.join(" ")} className="admin-input" /></label>
          <label className="md:col-span-2 lg:col-span-4"><span className="admin-label">Verification notes</span><textarea required name="verificationNotes" defaultValue={supply.verificationNotes} rows={3} className="admin-textarea" /></label>
          <label className="flex items-center gap-2 text-sm font-bold lg:col-span-2"><input type="checkbox" name="markVerified" defaultChecked /> Mark facts re-verified now</label>
          <button disabled={busy} className="admin-button md:col-span-2">{busy ? "Saving…" : "Save private supply facts"}</button>
        </form>
      )}
      {supply.variantId === null && (
        <form onSubmit={createVariantSupply} className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-zinc-200 bg-white p-3">
          <label className="min-w-48"><span className="admin-label">Exact variant id</span><input name="variantId" inputMode="numeric" className="admin-input" placeholder="Variant numeric id" /></label>
          <button type="submit" disabled={busy} className="admin-button admin-button-secondary">Create unverified variant supply row</button>
          <p className="admin-muted w-full text-xs">Use this when SKU-level buying or shipping economics differ. The new row starts unverified, so public pricing/checkout cannot use it until exact facts are edited and marked verified.</p>
        </form>
      )}
      <DestinationManager supplyId={supply.id} currency={supply.costCurrency} />
    </article>
  );
}

function CreateSupplierForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData(formElement);
      const response = await fetch("/api/admin/suppliers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: text(form.get("name")),
          supplierType: text(form.get("supplierType")),
          url: text(form.get("url")) || null,
          notes: text(form.get("notes")),
          isActive: true,
        }),
      });
      await readResponse(response);
      formElement.reset();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Supplier creation failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="admin-card grid gap-3 p-5 md:grid-cols-4">
      <h2 className="text-xl font-black md:col-span-4">Add supplier record</h2>
      {error && <p className="rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-700 md:col-span-4">{error}</p>}
      <label><span className="admin-label">Name</span><input required name="name" className="admin-input" /></label>
      <label><span className="admin-label">Type</span><select name="supplierType" className="admin-select"><option value="manual">manual</option><option value="aliexpress">aliexpress</option><option value="other">other</option></select></label>
      <label><span className="admin-label">URL</span><input name="url" className="admin-input" placeholder="https://…" /></label>
      <label><span className="admin-label">Notes</span><input name="notes" className="admin-input" /></label>
      <button disabled={busy} className="admin-button md:col-span-4 md:justify-self-start">{busy ? "Creating…" : "Create supplier"}</button>
    </form>
  );
}

export function SupplierAdminClient({
  suppliers,
  supplyRecords,
  initialSupplyId,
}: {
  suppliers: SupplierRecord[];
  supplyRecords: SupplyRecord[];
  initialSupplyId?: number;
}) {
  return (
    <div className="space-y-8">
      <CreateSupplierForm />
      <section>
        <h2 className="mb-3 text-2xl font-black">Supplier records</h2>
        <div className="grid gap-4 lg:grid-cols-2">{suppliers.map((supplier) => <SupplierEditor key={supplier.id} supplier={supplier} />)}</div>
      </section>
      <section>
        <h2 className="mb-3 text-2xl font-black">Product supply, availability and delivery facts</h2>
        <p className="admin-muted mb-4 max-w-4xl text-sm">These cards intentionally show private supplier economics because this page is server-authorized for administrators only. Do not copy these values into public product or customer-facing content.</p>
        <div className="space-y-4">
          {supplyRecords.map((supply) => <SupplyEditor key={supply.id} supply={supply} initiallyOpen={supply.id === initialSupplyId} />)}
        </div>
      </section>
    </div>
  );
}

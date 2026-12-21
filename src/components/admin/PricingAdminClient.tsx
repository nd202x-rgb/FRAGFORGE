"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface RuleRow {
  id: number;
  productId: number | null;
  productTitle: string | null;
  name: string;
  priority: number;
  profitType: "percentage" | "fixed" | "custom";
  profitPercentageBp: number | null;
  fixedProfitMinor: number | null;
  customPriceMinor: number | null;
  minimumProfitMinor: number;
  roundingIncrementMinor: number;
  roundingMode: string;
  targetCurrency: string;
  active: boolean;
}

interface FxRow {
  id: number;
  baseCurrency: string;
  targetCurrency: string;
  rate: string;
  source: string;
  fetchedAt: string;
  active: boolean;
}

interface ZoneRow {
  id: number;
  name: string;
  description: string;
  importDutyNotice: string;
  active: boolean;
  countries: string[];
  rates: Array<{ id: number; name: string; minDeliveryDays: number | null; maxDeliveryDays: number | null; priceMinor: number; currency: string; active: boolean }>;
}

function fmt(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; message: string }> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  return { ok: response.ok, message: response.ok ? "Saved" : json.error ?? "Request failed" };
}

export function PricingAdminClient({
  rules,
  fxRates,
  zones,
  products,
}: {
  rules: RuleRow[];
  fxRates: FxRow[];
  zones: ZoneRow[];
  products: Array<{ id: number; title: string }>;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);

  async function run(action: () => Promise<{ ok: boolean; message: string }>) {
    setBusy(true);
    const result = await action();
    setNotice(result.message);
    setBusy(false);
    if (result.ok) router.refresh();
  }

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const productRaw = String(form.get("productId") ?? "");
    const profitType = String(form.get("profitType")) as "percentage" | "fixed" | "custom";
    await run(() =>
      call("/api/admin/pricing/rules", "POST", {
        productId: productRaw ? Number(productRaw) : null,
        name: String(form.get("name") ?? ""),
        priority: Number(form.get("priority") ?? 0),
        profitType,
        profitPercentageBp: profitType === "percentage" ? Math.round(Number(form.get("profitPercentage") ?? 0) * 100) : null,
        fixedProfitMinor: profitType === "fixed" ? Math.round(Number(form.get("fixedProfit") ?? 0) * 100) : null,
        customPriceMinor: profitType === "custom" ? Math.round(Number(form.get("customPrice") ?? 0) * 100) : null,
        minimumProfitMinor: Math.round(Number(form.get("minimumProfit") ?? 0) * 100),
        roundingIncrementMinor: Math.max(1, Math.round(Number(form.get("roundingIncrement") ?? 1) * 100)),
        roundingMode: String(form.get("roundingMode") ?? "nearest"),
        targetCurrency: String(form.get("targetCurrency") ?? "USD").toUpperCase(),
        active: true,
      }),
    );
    (event.target as HTMLFormElement).reset();
  }

  async function submitPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const response = await fetch("/api/admin/pricing/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId: Number(form.get("previewProductId")),
        destinationCountryCode: String(form.get("previewCountry") ?? "").trim() || undefined,
        persistSnapshot: form.get("persistSnapshot") === "on",
      }),
    });
    const json = (await response.json()) as { data?: Record<string, unknown>; error?: string };
    setBusy(false);
    if (!response.ok) {
      setNotice(json.error ?? "Preview failed");
      setPreview(null);
    } else {
      setNotice("");
      setPreview(json.data ?? null);
    }
  }

  async function submitFx(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call("/api/admin/fx", "POST", {
        baseCurrency: String(form.get("baseCurrency") ?? "").toUpperCase(),
        targetCurrency: String(form.get("targetCurrency") ?? "").toUpperCase(),
        rate: String(form.get("rate") ?? ""),
        source: String(form.get("source") ?? ""),
        fetchedAt: new Date().toISOString(),
      }),
    );
    (event.target as HTMLFormElement).reset();
  }

  async function submitZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call("/api/admin/shipping/zones", "POST", {
        name: String(form.get("zoneName") ?? ""),
        description: String(form.get("zoneDescription") ?? ""),
        importDutyNotice: String(form.get("zoneDuty") ?? ""),
        countryCodes: String(form.get("zoneCountries") ?? "")
          .split(/[,\s]+/)
          .map((code) => code.trim().toUpperCase())
          .filter(Boolean),
      }),
    );
    (event.target as HTMLFormElement).reset();
  }

  async function submitRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call("/api/admin/shipping/rates", "POST", {
        zoneId: Number(form.get("rateZoneId")),
        name: String(form.get("rateName") ?? ""),
        minDeliveryDays: form.get("rateMin") ? Number(form.get("rateMin")) : null,
        maxDeliveryDays: form.get("rateMax") ? Number(form.get("rateMax")) : null,
        priceMinor: Math.round(Number(form.get("ratePrice") ?? 0) * 100),
        currency: String(form.get("rateCurrency") ?? "USD").toUpperCase(),
      }),
    );
    (event.target as HTMLFormElement).reset();
  }

  async function toggleZone(zone: ZoneRow) {
    await run(() =>
      call(`/api/admin/shipping/zones/${zone.id}`, "PATCH", {
        name: zone.name,
        description: zone.description,
        importDutyNotice: zone.importDutyNotice,
        countryCodes: zone.countries,
        active: !zone.active,
      }),
    );
  }

  async function toggleRate(zone: ZoneRow, rate: ZoneRow["rates"][number]) {
    await run(() =>
      call(`/api/admin/shipping/rates/${rate.id}`, "PATCH", {
        zoneId: zone.id,
        name: rate.name,
        minDeliveryDays: rate.minDeliveryDays,
        maxDeliveryDays: rate.maxDeliveryDays,
        priceMinor: rate.priceMinor,
        currency: rate.currency,
        active: !rate.active,
      }),
    );
  }

  async function submitCountry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call("/api/admin/shipping/countries", "POST", {
        code: String(form.get("countryCode") ?? "").trim().toUpperCase(),
        name: String(form.get("countryName") ?? "").trim(),
        region: String(form.get("countryRegion") ?? "").trim(),
        isActive: form.get("countryActive") === "on",
      }),
    );
    (event.target as HTMLFormElement).reset();
  }

  return (
    <div className="space-y-6">
      {notice && <p className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-bold">{notice}</p>}

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Pricing calculator preview</h2>
        <p className="admin-muted mt-1 text-sm">Server-side calculation from verified supplier economics. Output is private admin-only data.</p>
        <form onSubmit={submitPreview} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="admin-label">Product</span>
            <select name="previewProductId" required className="admin-select w-72">
              {products.map((product) => (
                <option key={product.id} value={product.id}>{product.id} — {product.title}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="admin-label">Destination country (optional)</span>
            <input name="previewCountry" className="admin-input w-32" maxLength={2} placeholder="US" />
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm font-bold">
            <input type="checkbox" name="persistSnapshot" /> Persist snapshot
          </label>
          <button className="admin-button" disabled={busy}>Calculate</button>
        </form>
        {preview && (
          <dl className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 text-sm sm:grid-cols-3 lg:grid-cols-4">
            <div><dt className="font-bold text-zinc-500">Supplier cost</dt><dd>{fmt(Number(preview.supplierCostMinor), String(preview.sourceCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">Supplier shipping</dt><dd>{fmt(Number(preview.supplierShippingMinor), String(preview.sourceCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">Other costs</dt><dd>{fmt(Number(preview.otherCostMinor), String(preview.sourceCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">FX rate</dt><dd>{String(preview.fxRate)}</dd></div>
            <div><dt className="font-bold text-zinc-500">Total cost</dt><dd>{fmt(Number(preview.totalCostMinor), String(preview.targetCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">Selling price</dt><dd className="font-black">{fmt(Number(preview.sellingPriceMinor), String(preview.targetCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">Profit</dt><dd className="font-black text-emerald-700">{fmt(Number(preview.profitMinor), String(preview.targetCurrency))}</dd></div>
            <div><dt className="font-bold text-zinc-500">Margin</dt><dd>{(Number(preview.marginBp) / 100).toFixed(1)}%</dd></div>
          </dl>
        )}
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Pricing rules</h2>
        <p className="admin-muted mt-1 text-sm">
          Product-specific rules override global rules. Percentage is entered in percent; money fields in major units
          (converted to integer minor units server-side). Active rules must share one customer selling currency so
          catalogue sorting and cart arithmetic never compare incompatible minor units; use FX display conversion for
          customer currency selection.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-900/10 text-xs uppercase tracking-wider text-zinc-500">
                <th className="px-3 py-2">Scope</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Values</th>
                <th className="px-3 py-2">Currency</th>
                <th className="px-3 py-2">Rounding</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">State</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rules.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-sm text-zinc-500">No pricing rules yet — products cannot be priced or published until a rule exists.</td></tr>
              )}
              {rules.map((rule) => (
                <tr key={rule.id} className="border-b border-zinc-900/5 last:border-0">
                  <td className="px-3 py-2 font-bold">{rule.productId ? `${rule.productTitle ?? rule.productId} (product-specific)` : "Global"}</td>
                  <td className="px-3 py-2">{rule.profitType}</td>
                  <td className="px-3 py-2 text-xs">
                    {rule.profitType === "percentage" && `${(rule.profitPercentageBp ?? 0) / 100}%`}
                    {rule.profitType === "fixed" && `fixed ${fmt(rule.fixedProfitMinor ?? 0, rule.targetCurrency)}`}
                    {rule.profitType === "custom" && `custom ${fmt(rule.customPriceMinor ?? 0, rule.targetCurrency)}`}
                    {rule.minimumProfitMinor > 0 && ` · min profit ${fmt(rule.minimumProfitMinor, rule.targetCurrency)}`}
                    {rule.name && <p className="admin-muted">{rule.name}</p>}
                  </td>
                  <td className="px-3 py-2">{rule.targetCurrency}</td>
                  <td className="px-3 py-2 text-xs">{rule.roundingMode} / {fmt(rule.roundingIncrementMinor, rule.targetCurrency)}</td>
                  <td className="px-3 py-2">{rule.priority}</td>
                  <td className="px-3 py-2"><span className="admin-chip">{rule.active ? "active" : "inactive"}</span></td>
                  <td className="px-3 py-2">
                    <div className="flex gap-1">
                      <button
                        className="admin-button admin-button-secondary px-2 py-1 text-xs"
                        disabled={busy}
                        onClick={() => run(() => call(`/api/admin/pricing/rules/${rule.id}`, "PATCH", { active: !rule.active }))}
                      >
                        {rule.active ? "Deactivate" : "Activate"}
                      </button>
                      <button
                        className="admin-button admin-button-danger px-2 py-1 text-xs"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("Delete this pricing rule? Audit snapshots keep historical values.")) {
                            void run(() => call(`/api/admin/pricing/rules/${rule.id}`, "DELETE"));
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={submitRule} className="mt-5 grid gap-3 rounded-xl bg-zinc-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block lg:col-span-2">
            <span className="admin-label">Scope (blank = global rule)</span>
            <select name="productId" className="admin-select">
              <option value="">Global — all products</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>{product.title}</option>
              ))}
            </select>
          </label>
          <label className="block"><span className="admin-label">Name/note</span><input name="name" className="admin-input" maxLength={120} /></label>
          <label className="block"><span className="admin-label">Priority</span><input name="priority" type="number" defaultValue={0} className="admin-input" /></label>
          <label className="block">
            <span className="admin-label">Profit type</span>
            <select name="profitType" className="admin-select" defaultValue="percentage">
              <option value="percentage">Percentage markup</option>
              <option value="fixed">Fixed profit</option>
              <option value="custom">Custom selling price</option>
            </select>
          </label>
          <label className="block"><span className="admin-label">Percentage (%)</span><input name="profitPercentage" type="number" step="0.01" min="0" className="admin-input" placeholder="30" /></label>
          <label className="block"><span className="admin-label">Fixed profit (major units)</span><input name="fixedProfit" type="number" step="0.01" min="0" className="admin-input" /></label>
          <label className="block"><span className="admin-label">Custom price (major units)</span><input name="customPrice" type="number" step="0.01" min="0" className="admin-input" /></label>
          <label className="block"><span className="admin-label">Minimum profit (major units)</span><input name="minimumProfit" type="number" step="0.01" min="0" defaultValue={0} className="admin-input" /></label>
          <label className="block"><span className="admin-label">Rounding increment (major units)</span><input name="roundingIncrement" type="number" step="0.01" min="0.01" defaultValue={0.01} className="admin-input" /></label>
          <label className="block">
            <span className="admin-label">Rounding mode</span>
            <select name="roundingMode" className="admin-select" defaultValue="nearest">
              <option value="nearest">Nearest</option>
              <option value="up">Up</option>
              <option value="down">Down</option>
              <option value="none">None</option>
            </select>
          </label>
          <label className="block">
            <span className="admin-label">Target currency</span>
            <select name="targetCurrency" className="admin-select" defaultValue="USD">
              <option value="USD">USD</option>
              <option value="LKR">LKR</option>
            </select>
          </label>
          <div className="flex items-end"><button className="admin-button" disabled={busy}>Create rule</button></div>
        </form>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Currency &amp; FX settings</h2>
        <p className="admin-muted mt-1 text-sm">
          Rates are administrator-entered with source and timestamp for audit. They are never invented. New rate rows
          supersede older rows for the same pair.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-900/10 text-xs uppercase tracking-wider text-zinc-500">
                <th className="px-3 py-2">Pair</th><th className="px-3 py-2">Rate</th><th className="px-3 py-2">Source</th><th className="px-3 py-2">Retrieved</th><th className="px-3 py-2">State</th>
              </tr>
            </thead>
            <tbody>
              {fxRates.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-sm text-zinc-500">No FX rates configured. LKR conversion fails closed until a rate exists.</td></tr>}
              {fxRates.map((rate) => (
                <tr key={rate.id} className="border-b border-zinc-900/5 last:border-0">
                  <td className="px-3 py-2 font-bold">{rate.baseCurrency} → {rate.targetCurrency}</td>
                  <td className="px-3 py-2">{rate.rate}</td>
                  <td className="px-3 py-2 text-xs">{rate.source}</td>
                  <td className="px-3 py-2 text-xs">{new Date(rate.fetchedAt).toLocaleString()}</td>
                  <td className="px-3 py-2"><span className="admin-chip">{rate.active ? "active" : "superseded"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={submitFx} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block"><span className="admin-label">Base</span>
            <select name="baseCurrency" className="admin-select w-28"><option>USD</option><option>LKR</option></select></label>
          <label className="block"><span className="admin-label">Target</span>
            <select name="targetCurrency" className="admin-select w-28"><option>LKR</option><option>USD</option></select></label>
          <label className="block"><span className="admin-label">Rate (decimal)</span><input name="rate" required className="admin-input w-36" placeholder="300.00" /></label>
          <label className="block"><span className="admin-label">Source (required for audit)</span><input name="source" required className="admin-input w-64" placeholder="e.g. Central Bank of Sri Lanka indicative rate" /></label>
          <button className="admin-button" disabled={busy}>Save rate</button>
        </form>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Shipping zones &amp; customer rates</h2>
        <p className="admin-muted mt-1 text-sm">These are customer-facing shipping charges, never supplier shipping costs. Countries outside zones fail closed at checkout.</p>
        <div className="mt-4 space-y-3">
          {zones.length === 0 && <p className="text-sm text-zinc-500">No shipping zones configured. All destinations are unsupported until zones exist.</p>}
          {zones.map((zone) => (
            <div key={zone.id} className="rounded-xl border border-zinc-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-black">{zone.name} {!zone.active && <span className="admin-chip">inactive</span>}</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="admin-chip">{zone.countries.join(", ") || "no countries"}</span>
                  <button type="button" disabled={busy} onClick={() => void toggleZone(zone)} className="admin-button admin-button-secondary !px-3 !py-1 text-xs">{zone.active ? "Deactivate" : "Activate"}</button>
                </div>
              </div>
              {zone.importDutyNotice && <p className="admin-muted mt-1 text-xs">{zone.importDutyNotice}</p>}
              <ul className="mt-2 space-y-1 text-sm">
                {zone.rates.map((rate) => (
                  <li key={rate.id}>
                    <strong>{rate.name}</strong>: {fmt(rate.priceMinor, rate.currency)}
                    {rate.minDeliveryDays !== null && rate.maxDeliveryDays !== null && ` · ${rate.minDeliveryDays}–${rate.maxDeliveryDays} days`}
                    {!rate.active && " · inactive"}
                    <button type="button" disabled={busy} onClick={() => void toggleRate(zone, rate)} className="ml-2 font-bold underline">{rate.active ? "Deactivate" : "Activate"}</button>
                  </li>
                ))}
                {zone.rates.length === 0 && <li className="text-zinc-500">No customer rates yet.</li>}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <form onSubmit={submitZone} className="grid gap-3 rounded-xl bg-zinc-50 p-4">
            <h3 className="font-black">Create zone</h3>
            <label className="block"><span className="admin-label">Name</span><input name="zoneName" required className="admin-input" /></label>
            <label className="block"><span className="admin-label">Country codes (comma separated)</span><input name="zoneCountries" required className="admin-input" placeholder="LK, US, GB" /></label>
            <label className="block"><span className="admin-label">Description</span><input name="zoneDescription" className="admin-input" /></label>
            <label className="block"><span className="admin-label">Import duty notice</span><input name="zoneDuty" className="admin-input" placeholder="Customer is responsible for import duties/taxes" /></label>
            <button className="admin-button" disabled={busy}>Create zone</button>
          </form>
          <form onSubmit={submitRate} className="grid gap-3 rounded-xl bg-zinc-50 p-4">
            <h3 className="font-black">Add customer shipping rate</h3>
            <label className="block"><span className="admin-label">Zone</span>
              <select name="rateZoneId" required className="admin-select">
                {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
              </select></label>
            <label className="block"><span className="admin-label">Name</span><input name="rateName" required className="admin-input" placeholder="Standard international" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="admin-label">Min days</span><input name="rateMin" type="number" min="0" className="admin-input" /></label>
              <label className="block"><span className="admin-label">Max days</span><input name="rateMax" type="number" min="0" className="admin-input" /></label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="admin-label">Price (major units)</span><input name="ratePrice" type="number" step="0.01" min="0" required className="admin-input" /></label>
              <label className="block"><span className="admin-label">Currency</span>
                <select name="rateCurrency" className="admin-select"><option>USD</option><option>LKR</option></select></label>
            </div>
            <button className="admin-button" disabled={busy} type="submit">Add rate</button>
          </form>
          <form onSubmit={submitCountry} className="grid gap-3 rounded-xl bg-zinc-50 p-4 lg:col-span-2">
            <h3 className="font-black">Add or correct country directory entry</h3>
            <p className="admin-muted text-xs">Directory presence is not a shipping promise. Zone membership, active customer rates and verified product destination evidence still decide checkout support.</p>
            <div className="grid gap-3 md:grid-cols-4">
              <label className="block"><span className="admin-label">ISO code</span><input name="countryCode" required maxLength={2} className="admin-input" placeholder="NZ" /></label>
              <label className="block"><span className="admin-label">Country name</span><input name="countryName" required className="admin-input" placeholder="New Zealand" /></label>
              <label className="block"><span className="admin-label">Region</span><input name="countryRegion" className="admin-input" placeholder="Oceania" /></label>
              <label className="flex items-end gap-2 pb-2 text-sm font-bold"><input type="checkbox" name="countryActive" defaultChecked /> Active directory entry</label>
            </div>
            <button className="admin-button md:justify-self-end" disabled={busy}>Save country</button>
          </form>
        </div>
      </section>
    </div>
  );
}

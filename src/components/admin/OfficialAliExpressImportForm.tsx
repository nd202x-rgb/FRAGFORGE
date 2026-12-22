"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export function OfficialAliExpressImportForm({
  enabled,
  reason,
  missingConfiguration,
  approvalSteps,
  categories,
}: {
  enabled: boolean;
  reason: string;
  missingConfiguration: string[];
  approvalSteps: string[];
  categories: Array<{ slug: string; name: string }>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ productId: number; warning?: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setSuccess(null);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/admin/imports/aliexpress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          productUrl: String(form.get("productUrl") ?? ""),
          countryCode: String(form.get("countryCode") ?? "LK").toUpperCase(),
          currency: String(form.get("currency") ?? "USD").toUpperCase(),
          categorySlug: String(form.get("categorySlug") ?? ""),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        data?: { productId: number; warning?: string };
        missingConfiguration?: string[];
      };
      if (!response.ok) {
        throw new Error(`${body.error ?? "Official API import failed"}${body.missingConfiguration?.length ? ` Missing: ${body.missingConfiguration.join(", ")}` : ""}`);
      }
      setSuccess(body.data ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Official API import failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="admin-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-black">Official AliExpress API import</h2>
        <span className={`admin-chip ${enabled ? "" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{enabled ? "configured" : "disabled"}</span>
      </div>
      <p className="admin-muted mt-1 text-sm leading-5">{reason}</p>
      {!enabled && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p><strong>Missing configuration:</strong> {missingConfiguration.length ? missingConfiguration.join(", ") : "none"}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {approvalSteps.slice(0, 4).map((step) => <li key={step}>{step}</li>)}
          </ol>
        </div>
      )}
      {error && <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{error}</div>}
      {success && (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          Pending draft #{success.productId} created. <Link className="font-bold underline" href={`/admin/products/${success.productId}`}>Open review</Link>. {success.warning}
        </div>
      )}
      <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-[1fr_12rem_8rem_8rem_auto]">
        <label>
          <span className="admin-label">Individual AliExpress product URL</span>
          <input required name="productUrl" className="admin-input" placeholder="https://www.aliexpress.com/item/1234567890.html" disabled={!enabled || pending} />
        </label>
        <label>
          <span className="admin-label">Catalog category</span>
          <select required name="categorySlug" className="admin-select" defaultValue="diecast-model-cars" disabled={!enabled || pending}>
            {categories.map((category) => (
              <option key={category.slug} value={category.slug}>{category.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="admin-label">Country</span>
          <input name="countryCode" className="admin-input" defaultValue="LK" maxLength={2} disabled={!enabled || pending} />
        </label>
        <label>
          <span className="admin-label">Currency</span>
          <input name="currency" className="admin-input" defaultValue="USD" maxLength={3} disabled={!enabled || pending} />
        </label>
        <div className="flex items-end">
          <button className="admin-button" disabled={!enabled || pending}>{pending ? "Importing…" : "Import pending draft"}</button>
        </div>
      </form>
    </section>
  );
}

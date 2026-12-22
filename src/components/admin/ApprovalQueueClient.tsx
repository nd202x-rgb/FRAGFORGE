"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface ApprovalQueueItem {
  productId: number;
  slug: string;
  title: string;
  status: string;
  contentRightsStatus: string;
  authenticityStatus: string;
  verifiedAt: string | null;
  createdAt: string;
}

const ACTIONS = [
  { action: "rights_verified", label: "Verify content rights" },
  { action: "authenticity_verified", label: "Verify authenticity/IP" },
  { action: "approved", label: "Approve data" },
  { action: "published", label: "Publish" },
  { action: "unpublished", label: "Unpublish" },
  { action: "rejected", label: "Reject", danger: true },
] as const;

export function ApprovalQueueClient({ rows }: { rows: ApprovalQueueItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runAction(productId: number, action: string, label: string) {
    const key = `${productId}:${action}`;
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      const note = action === "rejected" || action === "unpublished"
        ? window.prompt(`Optional audit note for ${label}`) ?? ""
        : "";
      const response = await fetch(`/api/admin/products/${productId}/transitions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? `${label} failed`);
      setMessage(`${label} completed for product #${productId}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${label} failed`);
    } finally {
      setBusy(null);
    }
  }

  if (rows.length === 0) {
    return (
      <div className="admin-card p-8 text-center">
        <h2 className="text-xl font-black">Approval queue is empty</h2>
        <p className="admin-muted mt-2 text-sm">Imported products awaiting verification will appear here.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{message}</div>}
      {rows.map((row) => (
        <article key={row.productId} className="admin-card p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="admin-chip">#{row.productId}</span>
                <span className="admin-chip">{row.status.replaceAll("_", " ")}</span>
                <span className="admin-chip">rights: {row.contentRightsStatus}</span>
                <span className="admin-chip">authenticity: {row.authenticityStatus}</span>
              </div>
              <h2 className="mt-3 text-xl font-black text-zinc-950">{row.title}</h2>
              <p className="admin-muted mt-1 text-sm">
                /{row.slug} · imported {new Date(row.createdAt).toLocaleString()} · data verified {row.verifiedAt ? new Date(row.verifiedAt).toLocaleString() : "not yet"}
              </p>
              <p className="admin-muted mt-2 text-sm">
                Publication requires verified content/image rights, authenticity/IP evidence, approved status and successful server-side pricing.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 lg:max-w-xl lg:justify-end">
              <Link href={`/admin/products/${row.productId}`} className="admin-button admin-button-secondary">Review details</Link>
              {ACTIONS.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => runAction(row.productId, item.action, item.label)}
                  className={`admin-button ${"danger" in item && item.danger ? "admin-button-danger" : item.action === "published" ? "" : "admin-button-secondary"}`}
                >
                  {busy === `${row.productId}:${item.action}` ? "Working…" : item.label}
                </button>
              ))}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

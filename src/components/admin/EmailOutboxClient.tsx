"use client";

import { useState } from "react";

export function EmailOutboxActions() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const process = async () => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/emails/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 20 }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: { sent: number; failed: number; disabled: boolean };
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Email processing failed");
      const result = payload.data;
      setMessage(
        result?.disabled
          ? "Email delivery is disabled because server configuration is missing. Rows were not simulated as sent."
          : `Processed outbox: ${result?.sent ?? 0} sent, ${result?.failed ?? 0} failed.`,
      );
      window.setTimeout(() => window.location.reload(), 700);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Email processing failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button type="button" className="admin-button" onClick={() => void process()} disabled={busy}>
        {busy ? "Processing…" : "Process due emails"}
      </button>
      {message && <p className="mt-3 text-sm font-bold text-emerald-800">{message}</p>}
      {error && <p className="mt-3 text-sm font-bold text-red-800">{error}</p>}
    </div>
  );
}

export function RetryEmailButton({ outboxId, disabled }: { outboxId: number; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/emails/${outboxId}/retry`, { method: "POST" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "Retry failed");
      }
      window.location.reload();
    } catch (cause) {
      window.alert(cause instanceof Error ? cause.message : "Retry failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="admin-button admin-button-secondary px-3 py-1.5 text-xs" disabled={disabled || busy} onClick={() => void retry()}>
      {busy ? "Queueing…" : "Retry"}
    </button>
  );
}

"use client";

import { useState } from "react";

export function PaymentRetryButton({ orderNumber }: { orderNumber: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/shop/payments/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderNumber, idempotencyKey: crypto.randomUUID() }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: { checkout?: { checkoutUrl: string | null; message?: string } };
        error?: string;
      };
      const checkout = payload.data?.checkout;
      if (response.ok && checkout?.checkoutUrl) {
        window.location.assign(checkout.checkoutUrl);
        return;
      }
      setMessage(payload.error ?? checkout?.message ?? "Hosted payment checkout is unavailable");
    } catch {
      setMessage("Hosted payment checkout is unavailable");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4">
      <button type="button" className="store-button w-full" disabled={busy} onClick={() => void retry()}>
        {busy ? "Preparing secure payment…" : "Continue to secure payment"}
      </button>
      {message && <p className="mt-2 text-xs font-semibold leading-5 text-amber-900">{message}</p>}
    </div>
  );
}

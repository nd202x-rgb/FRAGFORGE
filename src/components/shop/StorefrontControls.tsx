"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { PublicLocalizationDTO } from "@/lib/shop/types";

export function StorefrontControls({ localization }: { localization: PublicLocalizationDTO }) {
  const router = useRouter();
  const [countryCode, setCountryCode] = useState(localization.preference.countryCode ?? "");
  const [currency, setCurrency] = useState(localization.preference.currency);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selectedCountry = localization.countries.find((country) => country.code === countryCode);

  const save = (nextCountry: string, nextCurrency: string) => {
    setError(null);
    startTransition(() => {
      void fetch("/api/shop/localization", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ countryCode: nextCountry || null, currency: nextCurrency }),
      })
        .then(async (response) => {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          if (!response.ok) throw new Error(payload.error ?? "Unable to save localization");
          router.refresh();
        })
        .catch((cause) => setError(cause instanceof Error ? cause.message : "Unable to save localization"));
    });
  };

  return (
    <div className="store-card p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_150px]">
        <label>
          <span className="store-label">Destination</span>
          <select
            className="store-select"
            value={countryCode}
            disabled={pending}
            onChange={(event) => {
              setCountryCode(event.target.value);
              save(event.target.value, currency);
            }}
          >
            <option value="">Select destination</option>
            {localization.countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}{country.supported ? "" : " — not configured"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="store-label">Currency</span>
          <select
            className="store-select"
            value={currency}
            disabled={pending}
            onChange={(event) => {
              setCurrency(event.target.value);
              save(countryCode, event.target.value);
            }}
          >
            {localization.currencies.map((entry) => (
              <option key={entry.code} value={entry.code}>{entry.code}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {selectedCountry ? (
          selectedCountry.supported ? (
            <span className="store-chip border-emerald-200 bg-emerald-50 text-emerald-800">{selectedCountry.zoneName} configured</span>
          ) : (
            <span className="store-chip border-amber-200 bg-amber-50 text-amber-800">Shipping zone not configured</span>
          )
        ) : (
          <span className="store-chip">No destination selected</span>
        )}
        <span className="store-muted">
          Currency conversion uses admin-entered audited FX rates when available; otherwise original selling currency is shown.
        </span>
      </div>
      {selectedCountry?.importDutyNotice && <p className="store-muted mt-2 text-xs">{selectedCountry.importDutyNotice}</p>}
      {localization.fxRates[0] && (
        <p className="store-muted mt-2 text-[11px]">
          Audited currency conversion is active for {localization.fxRates[0].baseCurrency}/{localization.fxRates[0].targetCurrency}. Internal source metadata remains admin-only.
        </p>
      )}
      {error && <p className="mt-2 text-xs font-bold text-red-700">{error}</p>}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { PublicCheckoutQuoteDTO, PublicLocalizationDTO, StorefrontCartDTO } from "@/lib/shop/types";
import { formatClientMoney } from "./money";

interface CheckoutResponse {
  data?: {
    order?: { orderNumber: string };
    idempotentReplay?: boolean;
  };
  error?: string;
}

const emptyAddress = {
  fullName: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postalCode: "",
  countryCode: "",
  phone: "",
};

export function CheckoutClient({ accountEmail, accountName, checkoutEnabled }: { accountEmail: string; accountName: string; checkoutEnabled: boolean }) {
  const router = useRouter();
  const [cart, setCart] = useState<StorefrontCartDTO | null>(null);
  const [localization, setLocalization] = useState<PublicLocalizationDTO | null>(null);
  const [address, setAddress] = useState({ ...emptyAddress, fullName: accountName });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedShippingRateId, setSelectedShippingRateId] = useState<number | null>(null);
  const [quoteState, setQuoteState] = useState<{
    key: string;
    quote: PublicCheckoutQuoteDTO | null;
    error: string | null;
  } | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetch("/api/shop/cart", { cache: "no-store" }).then((response) => response.json()),
      fetch("/api/shop/localization", { cache: "no-store" }).then((response) => response.json()),
    ])
      .then(([cartPayload, localizationPayload]) => {
        if (cancelled) return;
        setCart((cartPayload as { data?: { cart?: StorefrontCartDTO } }).data?.cart ?? null);
        const nextLocalization = (localizationPayload as { data?: PublicLocalizationDTO }).data ?? null;
        setLocalization(nextLocalization);
        if (nextLocalization?.preference.countryCode) {
          setAddress((current) => ({ ...current, countryCode: nextLocalization.preference.countryCode ?? "" }));
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Unable to load secure checkout data");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedCountry = useMemo(
    () => localization?.countries.find((country) => country.code === address.countryCode) ?? null,
    [localization, address.countryCode],
  );
  const availableShippingRates = selectedCountry?.shippingRates ?? [];
  const shippingRate = availableShippingRates.find((rate) => rate.id === selectedShippingRateId) ?? availableShippingRates[0] ?? null;

  const desiredQuoteKey = checkoutEnabled && address.countryCode && shippingRate ? `${address.countryCode}:${shippingRate.id}` : "";
  useEffect(() => {
    if (!desiredQuoteKey || !address.countryCode || !shippingRate) return;
    let cancelled = false;
    void fetch("/api/shop/checkout/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ countryCode: address.countryCode, shippingRateId: shippingRate.id }),
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error ?? "Server quote failed");
        if (!cancelled) {
          setQuoteState({
            key: desiredQuoteKey,
            quote: (payload as { data?: { quote?: PublicCheckoutQuoteDTO } }).data?.quote ?? null,
            error: null,
          });
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setQuoteState({
            key: desiredQuoteKey,
            quote: null,
            error: cause instanceof Error ? cause.message : "Server quote failed",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desiredQuoteKey, checkoutEnabled, address.countryCode, shippingRate]);

  const quoteForContext = desiredQuoteKey && quoteState?.key === desiredQuoteKey ? quoteState : null;
  const quote = quoteForContext?.quote ?? null;
  const quoteError = quoteForContext?.error ?? null;
  const quoteLoading = Boolean(desiredQuoteKey) && quoteForContext === null;

  const update = (field: keyof typeof emptyAddress, value: string) => {
    setAddress((current) => ({ ...current, [field]: field === "countryCode" ? value.toUpperCase() : value }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (!quote) throw new Error("Wait for the exact server-calculated total before placing the order");
      const response = await fetch("/api/shop/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerName: address.fullName,
          shippingAddress: address,
          shippingRateId: shippingRate?.id,
          idempotencyKey,
          quoteHash: quote.quoteHash,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as CheckoutResponse;
      if (!response.ok) throw new Error(payload.error ?? "Checkout failed");
      const orderNumber = payload.data?.order?.orderNumber;
      if (!orderNumber) throw new Error("Order confirmation was not returned");

      // Order creation is only the first half of the real checkout flow. When
      // a provider adapter is enabled, immediately create/reuse the hosted
      // provider checkout for this exact order and send the customer there.
      // Browser success/cancel returns never mark the order paid.
      const paymentResponse = await fetch("/api/shop/payments/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderNumber, idempotencyKey: `hosted-${idempotencyKey}` }),
      });
      const paymentPayload = (await paymentResponse.json().catch(() => ({}))) as {
        data?: { checkout?: { enabled: boolean; checkoutUrl: string | null; message?: string } };
        error?: string;
      };
      const hostedCheckout = paymentPayload.data?.checkout;
      if (paymentResponse.ok && hostedCheckout?.enabled && hostedCheckout.checkoutUrl) {
        window.location.assign(hostedCheckout.checkoutUrl);
        return;
      }
      // Do not call an unpaid order a success. Preserve it for explicit retry
      // from the customer order page and surface the honest payment state.
      const reason = paymentPayload.error ?? hostedCheckout?.message ?? "hosted payment checkout was unavailable";
      router.push(`/orders/${encodeURIComponent(orderNumber)}?payment=unavailable&reason=${encodeURIComponent(reason.slice(0, 180))}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout failed");
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="store-card p-10 text-center text-sm font-bold text-zinc-600">Loading secure checkout…</div>;
  }
  if (!cart || cart.items.length === 0) {
    return (
      <div className="store-card p-10 text-center">
        <h2 className="text-3xl font-black text-zinc-950">Your cart is empty</h2>
        <p className="store-muted mx-auto mt-3 max-w-xl text-sm">Add collectibles before starting checkout.</p>
        <Link href="/shop" className="store-button mt-6">Browse collectibles</Link>
      </div>
    );
  }

  if (!checkoutEnabled) {
    return (
      <div className="store-card mx-auto max-w-3xl p-8 text-center">
        <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-black uppercase tracking-wider text-amber-900">Checkout disabled</span>
        <h2 className="mt-4 text-3xl font-black text-zinc-950">Real customer ordering is not active</h2>
        <p className="store-muted mx-auto mt-3 max-w-2xl text-sm leading-6">
          This store does not create customer orders while card payment is unapproved and unavailable. The server checkout endpoint fails closed with HTTP 503, so carts cannot become unpaid operational orders or supplier-purchase work items.
        </p>
        <div className="mt-5 rounded-xl border border-zinc-950/10 bg-zinc-50 p-4 text-left text-sm leading-6 text-zinc-700">
          <strong className="text-zinc-950">Required before activation:</strong> written approval from a Sri Lanka-compatible payment provider for this exact dropshipping catalogue; server-only credentials; hosted checkout; signed webhooks; server-to-server reconciliation; sandbox payment/refund tests; a live small-value pilot; and payout/fee reconciliation.
        </div>
        {cart.items.length > 0 && (
          <div className="mt-6 border-t border-zinc-950/10 pt-5 text-left">
            <p className="store-label">Cart preview only — not an order</p>
            {cart.items.map((item) => (
              <div key={item.id} className="flex justify-between gap-4 py-2 text-sm">
                <span className="font-bold text-zinc-800">{item.productTitle}{item.variantName ? ` — ${item.variantName}` : ""} × {item.quantity}</span>
                <span className="font-black">{item.displayLineTotal.formatted}</span>
              </div>
            ))}
          </div>
        )}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link href="/cart" className="store-button store-button-secondary">Return to cart</Link>
          <Link href="/shop" className="store-button">Continue browsing</Link>
        </div>
      </div>
    );
  }

  // The server quote is authoritative: quoting can merge a pre-login anonymous
  // cart into the account cart, while the read-only cart GET intentionally does
  // not mutate/merge state. Review exactly the lines whose hash will be ordered.
  const reviewItems = quote
    ? quote.items.map((item) => ({
        key: `quote-${item.productId}-${item.variantId ?? "base"}`,
        title: item.productTitle,
        variantName: item.variantName,
        quantity: item.quantity,
        lineTotal: formatClientMoney(item.lineTotal),
      }))
    : cart.items.map((item) => ({
        key: `cart-${item.id}`,
        title: item.productTitle,
        variantName: item.variantName,
        quantity: item.quantity,
        lineTotal: item.displayLineTotal.formatted,
      }));

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section className="store-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-950/10 pb-5">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Shipping details</p>
            <h2 className="mt-2 text-2xl font-black text-zinc-950">Delivery address</h2>
          </div>
          <span className="rounded-full border border-zinc-950/10 bg-zinc-100 px-3 py-1 text-xs font-bold text-zinc-700">{accountEmail}</span>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="store-label" htmlFor="fullName">Recipient full name</label>
            <input id="fullName" className="store-input" required minLength={2} maxLength={160} value={address.fullName} onChange={(event) => update("fullName", event.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="store-label" htmlFor="line1">Address line 1</label>
            <input id="line1" className="store-input" required minLength={2} maxLength={240} value={address.line1} onChange={(event) => update("line1", event.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="store-label" htmlFor="line2">Address line 2 (optional)</label>
            <input id="line2" className="store-input" maxLength={240} value={address.line2} onChange={(event) => update("line2", event.target.value)} />
          </div>
          <div>
            <label className="store-label" htmlFor="city">City</label>
            <input id="city" className="store-input" required maxLength={120} value={address.city} onChange={(event) => update("city", event.target.value)} />
          </div>
          <div>
            <label className="store-label" htmlFor="region">State / region</label>
            <input id="region" className="store-input" maxLength={120} value={address.region} onChange={(event) => update("region", event.target.value)} />
          </div>
          <div>
            <label className="store-label" htmlFor="postalCode">Postal code</label>
            <input id="postalCode" className="store-input" maxLength={40} value={address.postalCode} onChange={(event) => update("postalCode", event.target.value)} />
          </div>
          <div>
            <label className="store-label" htmlFor="countryCode">Country</label>
            <select id="countryCode" className="store-input" required value={address.countryCode} onChange={(event) => update("countryCode", event.target.value)}>
              <option value="">Select destination</option>
              {(localization?.countries ?? []).map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name} ({country.code}){country.supported ? "" : " — not configured"}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="store-label" htmlFor="shippingRateId">Shipping service</label>
            <select
              id="shippingRateId"
              className="store-input"
              required
              value={shippingRate?.id ?? ""}
              onChange={(event) => setSelectedShippingRateId(Number(event.target.value))}
              disabled={availableShippingRates.length === 0}
            >
              {availableShippingRates.length === 0 && <option value="">No verified service for this destination</option>}
              {availableShippingRates.map((rate) => (
                <option key={rate.id} value={rate.id}>
                  {rate.name} — {formatClientMoney(rate.price)}{rate.minDeliveryDays !== null && rate.maxDeliveryDays !== null ? ` · ${rate.minDeliveryDays}–${rate.maxDeliveryDays} days` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="store-label" htmlFor="phone">Phone (optional)</label>
            <input id="phone" className="store-input" maxLength={60} value={address.phone} onChange={(event) => update("phone", event.target.value)} />
          </div>
        </div>

        {selectedCountry && !selectedCountry.supported && (
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
            Shipping to {selectedCountry.name} is not configured. Checkout fails closed rather than inventing delivery service.
          </p>
        )}
        {selectedCountry?.importDutyNotice && (
          <p className="store-muted mt-4 rounded-xl border border-zinc-950/10 bg-zinc-50 p-3 text-sm">{selectedCountry.importDutyNotice}</p>
        )}
      </section>

      <aside className="store-card h-fit p-6 lg:sticky lg:top-24">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Server-verified order</p>
        <div className="mt-5 space-y-3">
          {reviewItems.map((item) => (
            <div key={item.key} className="flex justify-between gap-3 text-sm">
              <span className="font-bold text-zinc-800">{item.title}{item.variantName ? ` — ${item.variantName}` : ""} × {item.quantity}</span>
              <span className="font-black text-zinc-950">{item.lineTotal}</span>
            </div>
          ))}
        </div>
        <div className="mt-5 space-y-2 border-t border-zinc-950/10 pt-4 text-sm">
          <div className="flex justify-between"><span className="store-muted">Product total</span><strong>{quote ? formatClientMoney(quote.subtotal) : cart.displaySubtotal.formatted}</strong></div>
          <div className="flex justify-between">
            <span className="store-muted">Customer shipping</span>
            <strong>{quote ? formatClientMoney(quote.shipping) : shippingRate ? formatClientMoney(shippingRate.price) : "verified at server"}</strong>
          </div>
          <div className="flex justify-between"><span className="store-muted">Tax/duties collected now</span><strong>{quote ? formatClientMoney(quote.tax) : "—"}</strong></div>
          <div className="flex justify-between border-t border-zinc-950/10 pt-3 text-lg"><span className="font-black text-zinc-950">Grand total</span><strong className="font-black text-zinc-950">{quote ? formatClientMoney(quote.total) : quoteLoading ? "Calculating…" : "Unavailable"}</strong></div>
          {quote && <div className="text-right text-xs font-bold text-zinc-500">Exact server currency: {quote.currency}</div>}
        </div>
        {quoteError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{quoteError}</p>}
        <p className="store-muted mt-4 text-xs leading-5">
          The displayed grand total is calculated by the server for this exact cart, destination and shipping rate. Checkout revalidates the quote hash before saving an order; if anything changes, you must review the new total. No card is collected here.
        </p>
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold leading-5 text-amber-900">
          Card payment remains provider-approval gated. Order placement records the exact reviewed total first; money is captured only through the hosted provider after verification.
        </div>
        <button type="submit" className="store-button mt-5 w-full" disabled={submitting || quoteLoading || !quote || !selectedCountry?.supported || !shippingRate}>
          {submitting ? "Recording order…" : "Place order with reviewed total"}
        </button>
        {error && <p className="mt-3 text-sm font-bold text-red-700">{error}</p>}
      </aside>
    </form>
  );
}

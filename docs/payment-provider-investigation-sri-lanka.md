# Sri Lanka payment-provider investigation

Review date: 2026-12-21. This is an operational decision record, not legal, tax or financial advice.

## Decision status

**No real customer card checkout may be activated yet.** The default configuration still uses the explicit `DisabledPaymentProvider`, returns an honest disabled state, and cannot mark an order paid manually. A concrete Stripe hosted-checkout adapter now exists as implementation architecture, but it is deliberately inert unless all server-only credentials, signed webhook configuration, written provider-approval evidence and the separate public checkout flag are present. Activation requires an approved merchant account, signed webhook credentials, test evidence, refund/cancellation support, and confirmation that the provider can legally underwrite this dropshipping catalog and international fulfillment model. The adapter's existence is **not** evidence that Stripe or any provider has approved this business.

## Evidence already checked

- Stripe public global-availability documentation was fetched. Sri Lanka did not appear in the fetched availability content. Absence from that fetched page is treated as **not currently confirmed for a Sri-Lanka-domiciled merchant**, not as a permanent legal conclusion.
- PayHere public/support pages returned HTTP 403 to automated retrieval. PayHere remains a **candidate requiring direct manual verification**; no claim is made here about current underwriting, currencies, payout support or approval.
- No production provider contract, approval email, sandbox account, webhook secret or merchant ID is present in this repository or environment. Those facts intentionally keep checkout disabled.

## Provider comparison matrix

| Candidate | Sri Lanka merchant availability | Integration fit | Main approval risk | Current decision |
|---|---|---|---|---|
| Stripe | **Not confirmed** for Sri Lanka from the checked public availability content | Excellent hosted Checkout, signed webhooks, payment metadata, server retrieval, refunds and cancellation APIs | May require an entity in a supported country; cross-border structure creates legal/tax/banking questions | Do not use unless Stripe confirms the exact legal entity and business model in writing |
| PayHere | **Unverified candidate**; direct manual onboarding confirmation required because automated public-page access was blocked | Potentially strong local fit if it supports hosted checkout, server callbacks, payment/order metadata, server-side inquiry and refunds for this use case | Merchant-category approval for international collectibles/dropshipping; exact refund and international-card capabilities must be evidenced | First manual due-diligence call, but not approved |
| Verifone/2Checkout | **Unverified** for a Sri-Lanka-domiciled merchant and this exact business model | Historically oriented toward international digital commerce; exact hosted checkout/webhook/refund capabilities must be confirmed for the offered product | Underwriting, settlement currency, payout timing, dropshipping risk review | Secondary manual due-diligence candidate |
| Bank-provided Sri Lankan internet payment gateway | **Unverified** | Potentially strongest local acquiring relationship if hosted page plus signed server notification/inquiry are available | Integration quality varies; international cards, currencies, refunds and chargeback workflow need written confirmation | Ask the business bank after PayHere/Verifone requirements are understood |

## Non-negotiable technical requirements

A provider adapter may be enabled only when all of the following are true:

1. Hosted checkout or provider tokenization is used; raw card data never touches FragForge infrastructure.
2. Webhook/IPN payloads are cryptographically verified with provider-issued secrets.
3. Every payment is retrieved again through a server-to-server provider API before order state changes.
4. Provider metadata independently contains the exact FragForge `order_number` and the originating provider checkout/session identifier.
5. Amount and currency match immutable server-side order/payment rows; amount equality alone is never accepted.
6. Refund, partial-refund, cancellation/expiration and failure states are testable in sandbox and mapped idempotently. A refund webhook event type is never sufficient: the exact refund object must be retrieved server-to-server, must be in a terminal successful state, must match the payment/refund identifiers and amount/currency, and the provider must expose a cumulative refunded total for reconciliation.
7. Webhook replay protection is supported by unique provider event IDs and database uniqueness.
8. Live and test keys are separate environment secrets; no key is committed.
9. Checkout success/cancel browser URLs are treated only as navigation, never as payment proof.
10. The provider approves the actual collectibles, international shipping, supplier-fulfillment/dropshipping model, refund policy and expected countries in writing.

## Exact evidence to collect before implementation

For each shortlisted provider record the following in the private operations file/password manager, never in Git:

- legal entity and country approved for onboarding;
- merchant ID/account ID and sandbox account;
- written confirmation that international collectibles dropshipping is an accepted business model;
- supported presentment currencies, settlement currency and payout timing to Sri Lankan banking;
- international-card acceptance and any country restrictions;
- refund/partial-refund support and API availability;
- hosted checkout URL format and expiration behavior;
- webhook signature algorithm, secret rotation procedure and IP/event replay guidance;
- server-to-server payment retrieval endpoint and exact order metadata fields;
- sandbox test card matrix for success, failure, cancellation, refund and duplicate webhook delivery;
- fees, chargeback fees, reserve/rolling-reserve terms and settlement schedule;
- support contact and escalation path.

## Recommended next action

1. Contact PayHere and Verifone/2Checkout manually with the exact business description and ask every item in the evidence list.
2. Ask the business bank whether it offers a compliant international internet payment gateway.
3. If written approval is obtained for Stripe or another suitable provider, configure the concrete adapter first in sandbox and run the documented end-to-end test matrix. For Stripe this includes `SHOP_PAYMENT_PROVIDER=stripe`, server-only `STRIPE_SECRET_KEY`, a distinct commerce webhook signing secret `SHOP_STRIPE_WEBHOOK_SECRET`, `SHOP_PAYMENT_PROVIDER_APPROVED=true`, and a non-secret `SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE` identifying where the private approval evidence is stored. These owner-attestation variables do not replace actual provider underwriting.
4. Keep `SHOP_CHECKOUT_ENABLED=false` until sandbox success/expiry/failure/refund/replay tests pass, then run a final small-value live-payment/refund test and obtain owner approval before enabling it.
5. Register `POST /api/shop/payments/stripe/webhook` in the provider dashboard for checkout completion/expiry, payment success/failure and refund lifecycle events. Browser return URLs must never be treated as proof.
6. For the current Stripe architecture, use hosted Checkout in synchronous card-only automatic-capture mode. If a provider configuration ever introduces asynchronous methods, the system intentionally treats provider-reported `processing` as non-terminal: finite stock remains reserved, replacement checkout is blocked, terminal capture atomically revalidates/re-acquires the original hold, and stock failure quarantines fulfillment in manual review rather than silently overselling.
7. Before live activation, run sandbox tests proving live/test mode propagation and mismatch rejection, checkout expiry/cancellation, processing-to-success and processing-to-failure transitions, duplicate-capture refund quarantine, partial/full refunds, replay delivery, and late capture after reservation expiry. A live-mode event must never reconcile against a test-mode local attempt or vice versa.

## Environment variables a concrete adapter is expected to require

Names must be finalized with the selected provider, but the operational shape should be:

- `SHOP_PAYMENT_PROVIDER`
- `<PROVIDER>_MERCHANT_ID` if applicable
- `<PROVIDER>_API_KEY` or equivalent server credential
- `<PROVIDER>_WEBHOOK_SECRET`
- `<PROVIDER>_MODE=test|live` if applicable
- `<PROVIDER>_API_BASE_URL` if non-default

For the implemented Stripe adapter the exact current names are `STRIPE_SECRET_KEY`, `SHOP_STRIPE_WEBHOOK_SECRET`, `SHOP_PAYMENT_PROVIDER_APPROVED`, `SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE`, `SHOP_PAYMENT_PROVIDER=stripe` and `SHOP_CHECKOUT_ENABLED`. GO PRO uses the separate `STRIPE_WEBHOOK_SECRET`; do not reuse endpoint secrets blindly.

These values are external secrets. They must not be committed to Git or written into this document.

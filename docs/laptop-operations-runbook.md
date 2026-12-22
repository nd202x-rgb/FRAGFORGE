# FragForge laptop operations runbook

This runbook is the owner-facing launch/operations contract. Nothing here activates real payments, email delivery or AliExpress API traffic by itself.

## 1. Packaged laptop app

The Electron app starts Next internally on loopback port **3480** and exposes the browser-facing local edge on loopback port **3478** by default. The edge strips client-supplied forwarding/trust headers, injects the real socket address, and adds a server-only trusted-edge token before proxying to Next. Payment-provider webhooks are exempt from trusted-edge identity because they are authenticated independently by provider signatures. LAN binding (`0.0.0.0`) is disabled by default because plain HTTP on an untrusted LAN exposes the admin login, cookies-in-transit, customer PII and private supplier economics. It may be enabled only as a deliberate owner opt-in with the real process environment variable `FF_ELECTRON_BIND_LAN=true` after understanding that threat; because the listener binding is chosen before owner JSON is read, `fragforge-config.json` cannot control this setting. Prefer loopback plus authenticated TLS or a properly configured tunnel.

On first run the app creates `userData/runtime-secrets.json` with owner-only file permissions. It contains generated secrets such as `SHOP_SESSION_SECRET`, `SHOP_DATA_ENCRYPTION_KEY` and `SHOP_TRUSTED_PROXY_TOKEN`. Back it up securely; losing the encryption key makes encrypted customer-address data unrecoverable.

Persistent application data is rooted under Electron `userData`:

- database: `userData/data/fragforge.db`
- product uploads: `userData/data/uploads/products`
- chat uploads: `userData/data/uploads/chat`

Back up the whole `userData/data` directory while the app is closed. The packaging script never silently embeds an unreviewed working database because it can contain customer PII/session artifacts/private supplier economics; include seed data only through a deliberate reviewed export and explicit packaging opt-in. Do not put the live database or uploads inside a synchronised public folder.

Owner-controlled optional configuration can be placed in `userData/fragforge-config.json` with chmod-600-equivalent permissions, for example:

```json
{
  "env": {
    "APP_BASE_URL": "https://your-stable-canonical-domain.example",
    "ADMIN_USER_IDS": "1",
    "RESEND_API_KEY": "paste-only-in-local-owner-file",
    "ORDERS_FROM_EMAIL": "orders@your-verified-domain.example",
    "ADMIN_ORDER_EMAIL": "private-admin@example.com",
    "SHOP_PAYMENT_PROVIDER": "disabled",
    "SHOP_CHECKOUT_ENABLED": "false"
  }
}
```

`electron/prepare.mjs` deliberately does **not** bake `OPENAI_API_KEY`, `STRIPE_SECRET_KEY` or other secret values into distributed application files. Prefer real environment variables for live secrets where possible. If a secret is placed in the owner-only JSON file, protect and back up that file like a password database.

For non-Electron local development, `SHOP_TRUSTED_PROXY_TOKEN` may be absent. That direct laptop/LAN mode uses one conservative shared `local-direct` abuse bucket so registration, cart and admin actions remain usable. It is not sufficient public-internet edge protection. Any internet deployment must use a real reverse proxy that strips inbound forwarding/trust headers and injects both the client socket IP and the configured secret token.


### Stable public origin for payments/webhooks

A Cloudflare **quick tunnel** creates a random `*.trycloudflare.com` hostname on each run. It is useful only for temporary reachability demonstrations and is not a reliable payment/webhook origin. Commerce checkout refuses activation when `APP_BASE_URL` is loopback or otherwise not a canonical HTTPS origin. Before enabling payments the owner must:

1. use a stable public HTTPS domain, Cloudflare named tunnel or authenticated reverse proxy;
2. configure the named tunnel ingress to the laptop edge (`http://127.0.0.1:3478`) where applicable;
3. set `APP_BASE_URL` to exactly that stable public origin in `userData/fragforge-config.json` or the process environment;
4. if using a named tunnel, provide `CLOUDFLARE_TUNNEL_TOKEN` through the same owner-only configuration/environment;
5. register the stable webhook URL `https://<domain>/api/shop/payments/stripe/webhook` only after provider approval and sandbox validation.

Changing tunnel hostnames after orders are created invalidates hosted success/cancel expectations and operational reconciliation, so do not treat random quick-tunnel URLs as production configuration.

## 2. Real customer payment activation gate

The commerce Stripe adapter exists as concrete architecture, but it is intentionally inert until all of these are true:

1. A payment provider approves the exact Sri Lankan/international collectibles dropshipping business in writing.
2. The owner records private evidence of that approval outside Git and sets `SHOP_PAYMENT_PROVIDER_APPROVED=true` plus a non-secret `SHOP_PAYMENT_PROVIDER_APPROVAL_REFERENCE` note.
3. Server-only credentials are configured: `STRIPE_SECRET_KEY` and `SHOP_STRIPE_WEBHOOK_SECRET` for the Stripe commerce adapter.
4. `SHOP_PAYMENT_PROVIDER=stripe` is selected.
5. The signed webhook endpoint `POST /api/shop/payments/stripe/webhook` is registered in the provider dashboard for checkout completion/expiry, payment success/failure and refund events.
6. Sandbox tests prove payment success, browser abandonment, checkout expiry, duplicate webhook replay, payment failure, partial refund, full refund and cancellation reconciliation.
7. The owner performs a small live payment and live refund test.
8. Only then `SHOP_CHECKOUT_ENABLED=true` is set for customers.

Browser success/cancel URLs are navigation only. Only signed webhooks plus server-to-server provider retrieval may mark payment/refund state. Administrators cannot mark an order paid manually.

Cancellation rules are deliberate:

- unpaid pending/awaiting-payment orders can be cancelled only after any open hosted checkout is provider-cancelled/expired;
- paid or partially refunded orders cannot be cancelled while the customer remains charged;
- refund initiation calls the provider but does not alter local accounting until signed webhook verification and exact server-to-server refund reconciliation;
- expired hosted checkouts are closed only after server-retrieved terminal provider state.

## 3. GO PRO payment lifecycle

GO PRO checkout is explicitly disabled unless `GOPRO_PAYMENTS_ENABLED=true`, written provider approval evidence is configured, sandbox webhook tests are attested, canonical `APP_BASE_URL` is valid and credentials exist. It uses separate Stripe webhook signing secret `STRIPE_WEBHOOK_SECRET` at `POST /api/gopro/webhook`. Browser confirmation is only a convenience path and validates the exact server-retrieved session against the signed-in account, subscription mode, product metadata, currency and amount. Entitlement revocation is webhook-reconciled for subscription cancellation, invoice payment failure, fully refunded charges and disputes. Direct messages are intentionally **free for all registered users** and must not be described or gated as GO PRO-only.

## 4. Transactional email activation

Email is not fake-sent. Without configuration, outbox rows remain pending/failed with explicit errors. Required owner actions:

1. Verify the sending domain in Resend.
2. Create a server-only API key.
3. Configure `RESEND_API_KEY`, `ORDERS_FROM_EMAIL` and `ADMIN_ORDER_EMAIL` outside Git.
4. Send a test email to a mailbox you control and verify SPF/DKIM/domain alignment in Resend.
5. Use the admin outbox processing action or a supervised operator process; this repository does not install an unsupervised background daemon.

Order/payment notification content must contain customer-facing totals only, never supplier cost, supplier shipping, profit or margin.

## 5. AliExpress supplier operations

Automatic AliExpress Open Platform access remains disabled until the owner obtains official approval/credentials and validates exact signed calls in the official test console. The repository does not scrape AliExpress and does not place supplier orders automatically.

Until official API approval exists, the compliant workflow is:

1. manually review supplier listing, ratings, delivery countries/times, authenticity/IP risk and customer-visible media rights;
2. enter supplier facts privately in the admin import/product workflow;
3. verify destination-specific delivery facts;
4. approve and publish only after review;
5. after verified customer payment, purchase manually from the supplier using the fulfillment checklist;
6. paste supplier order/tracking references privately into admin fulfillment fields.

Supplier deactivation is operational, not cosmetic: inactive suppliers are excluded from pricing/purchasing/public availability and affected published products are revalidated/unpublished if no active alternative supply exists.

## 6. Required operating data before launch

The shop must not imply international support merely because a country is assigned to a zone. Configure all of the following before enabling checkout:

- one canonical active selling currency across active pricing rules;
- audited FX rates with source/time for supplier-cost conversion;
- active shipping zones and active customer shipping rates for every advertised destination;
- real verified supplier/product/destination records;
- payment approval/credentials/webhooks as above;
- email domain/credentials as above;
- backup process for database, uploads and runtime secrets.

Public catalogue and checkout are designed to fail closed or mark items unavailable when this data is absent or inconsistent. Those failures are launch prerequisites, not defects to hide.

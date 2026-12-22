# AliExpress official API import investigation

Review date: 2026-12-21. This is an operational decision record, not legal advice.

## Decision status

**Official AliExpress API import is not available or validated in the current environment.** No application approval, API permission group, app key/secret, OAuth access/refresh tokens, exact approved gateway confirmation, written content/image reuse authorization, Sri Lanka eligibility confirmation, freight evidence, or signed test-console validation exists. The application therefore keeps `ALIEXPRESS_API_ENABLED=false` and `ALIEXPRESS_API_VALIDATED=false` and must not represent API import as working.

The manual paste-and-verify import workflow remains the only legitimate import path. It parses an individual AliExpress product URL locally, does not fetch or scrape the page, and requires an administrator to enter independently verified facts, economics, image rights, authenticity evidence, destination shipping and delivery estimates before approval.

## Integration architecture present in the repository

- `src/lib/suppliers/aliexpress.ts` implements a disabled official-API client architecture for product search, product detail and freight-query calls.
- Calls use server-only credentials and deterministic TOP-style request signing.
- Automatic supplier ordering and supplier payment are permanently disabled in the initial workflow.
- Imported API data is normalized conservatively into a pending draft; it cannot bypass content-rights, authenticity, pricing or administrator approval gates.
- Marketplace CDN image URLs are never stored as public image URLs or hotlinked. `src/lib/suppliers/aliexpress-media.ts` implements an explicitly authorized controlled-copy pipeline: after written media storage/reuse permission exists and `ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true` is set, the server retrieves only the exact API-returned AliExpress CDN asset, enforces a 5 MB/time limit, validates the actual JPEG/PNG/WebP bytes, derives the extension from those bytes, stores the copy in the persistent owner-only product-upload root, and keeps the remote asset URL only as private admin provenance. If authorization or validation is absent, copying and official import remain disabled.
- The gateway is hard-validated before any signed request. Only exact approved HTTPS official endpoints in the code allowlist are accepted. HTTP, lookalike hosts, userinfo, non-default ports, query strings, fragments, or unapproved paths fail closed so app keys/session tokens cannot be posted to an attacker-controlled or mistaken endpoint.

## External approval and validation steps still required

The owner must complete these steps outside the repository:

1. Apply through the official AliExpress Open Platform with the owner's real account and request the Dropshipper/DS application scenario and API permission group.
2. Complete the compliance questionnaire and provide accurate registered-user, country/entry-type, business, legal-representative and contact information.
3. Obtain written confirmation whether a Sri Lankan-owned buyer-side dropshipping application is eligible.
4. Obtain written permission scope for storing and republishing product titles, descriptions, specifications, variants, prices, freight data and images. Do not copy images or supplier content outside that scope.
5. Confirm the exact production/test gateway in the approved console. The current allowlist contains only endpoints believed to be official; if the approved console issues another endpoint, update the allowlist after review rather than weakening validation.
6. Validate every signed method in the official test console, especially exact product-search/detail/freight parameter names and response schemas.
7. Confirm Sri Lanka shipping, LKR/USD currency behavior, delivery estimates and buyer-side supplier checkout flow using real approved evidence.
8. Confirm rate limits, OAuth refresh behavior, data-retention rules, attribution obligations, prohibited uses and deletion requirements.
9. Only then install server-only `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, `ALIEXPRESS_ACCESS_TOKEN`, `ALIEXPRESS_REFRESH_TOKEN`, the exact approved `ALIEXPRESS_API_GATEWAY`, set `ALIEXPRESS_API_ENABLED=true`, after successful validation set `ALIEXPRESS_API_VALIDATED=true`, and only if the written permission scope genuinely includes image storage/reuse set `ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true`.

## Explicit prohibitions

- No AliExpress HTML scraping or unauthorized extraction.
- No third-party scraper fallback.
- No automatic supplier order creation or supplier payment.
- No fake inventory, invented shipping facts, copied images without license/authorization, or publication without administrator approval.
- No credential values in Git, documentation, screenshots, logs or client-side JavaScript.

## Current operational outcome

Because the external approval chain is absent, the correct behavior is a visible disabled state in `/admin/products/import` and `/api/admin/imports/aliexpress/status`. This is intentional and is not a defect that can be fixed purely in source code.

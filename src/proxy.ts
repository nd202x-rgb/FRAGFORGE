import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";

/**
 * Network-boundary CSRF and abuse controls for cookie-authenticated API
 * mutations. Proxy defaults to the Node.js runtime in Next.js 16.
 *
 * Fixed windows are persisted transactionally in the same SQLite database as the
 * application so restarts/parallel Node processes sharing the database cannot
 * reset or diverge from the abuse counters. A horizontally scaled deployment
 * still needs shared edge/WAF/Redis limiting because SQLite itself is not a
 * multi-host write store.
 */
const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function mutationIdentity(request: NextRequest): string | null {
  const trustedToken = process.env.SHOP_TRUSTED_PROXY_TOKEN;
  if (trustedToken) {
    if (request.headers.get("x-ff-proxy-trust") !== trustedToken) return null;
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    return forwarded ? `ip:${forwarded}` : null;
  }

  // Local-first laptop/direct operation has no socket IP in the Next proxy and
  // no edge component. Development/test use a conservative shared direct bucket,
  // but production must fail closed by default: one unauthenticated global
  // bucket is not safe internet protection and silently deploying it would be
  // worse than refusing traffic. A private owner-operated laptop/standalone
  // deployment may deliberately opt in with SHOP_ALLOW_LOCAL_DIRECT=true after
  // reading the threat warning in .env.example.
  if (process.env.NODE_ENV === "production" && process.env.SHOP_ALLOW_LOCAL_DIRECT !== "true") return null;
  return "local-direct";
}

function expectedHost(request: NextRequest): string {
  // Do not trust client-supplied forwarding headers for the CSRF origin decision;
  // a properly configured edge proxy preserves Host, and nextUrl is the fallback.
  return (request.headers.get("host") ?? request.nextUrl.host).toLowerCase();
}

function hasValidMutationOrigin(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  // Cross-site and same-site subdomain requests are not accepted for mutations.
  // 'none' covers direct/non-browser requests; cookie-bearing browser requests
  // still need exact Origin evidence below when available.
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) return false;

  const origin = request.headers.get("origin");
  if (!origin) {
    // Older/nonstandard clients may omit metadata. Without a session cookie the
    // request cannot use ambient authority; with one, require same-origin metadata.
    return !request.cookies.get("ff_session") || fetchSite === "same-origin";
  }
  try {
    return new URL(origin).host.toLowerCase() === expectedHost(request);
  } catch {
    return false;
  }
}

function ratePolicy(pathname: string): { name: string; limit: number; windowMs: number } {
  if (pathname.startsWith("/api/auth/")) return { name: "auth", limit: 12, windowMs: 10 * 60_000 };
  if (pathname === "/api/shop/checkout" || pathname === "/api/shop/payments/checkout") {
    return { name: "checkout", limit: 10, windowMs: 10 * 60_000 };
  }
  if (pathname.startsWith("/api/admin/")) return { name: "admin", limit: 180, windowMs: 10 * 60_000 };
  if (pathname.startsWith("/api/community/")) return { name: "community", limit: 40, windowMs: 10 * 60_000 };
  return { name: "api-mutation", limit: 90, windowMs: 10 * 60_000 };
}

function throttle(request: NextRequest, identity: string): { limited: boolean; retryAfter: number } {
  const policy = ratePolicy(request.nextUrl.pathname);
  // Do not persist raw IP addresses or credential fragments. The digest is
  // stable enough for abuse control while reducing stored network-identifying
  // data. Client-controlled cookies are deliberately not part of the identity:
  // rotating ff_session must never create a fresh abuse budget.
  const identityDigest = createHmac("sha256", process.env.SHOP_TRUSTED_PROXY_TOKEN ?? "unconfigured-edge").update(`fragforge-rate-limit:${identity}`).digest("hex");
  const key = `${policy.name}:${identityDigest}`;
  const now = Date.now();
  const resetAt = now + policy.windowMs;
  const db = getDb();
  const row = db
    .prepare(
      `INSERT INTO app_rate_limit_buckets (bucket_key, count, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN app_rate_limit_buckets.reset_at <= ? THEN 1 ELSE app_rate_limit_buckets.count + 1 END,
         reset_at = CASE WHEN app_rate_limit_buckets.reset_at <= ? THEN ? ELSE app_rate_limit_buckets.reset_at END
       RETURNING count, reset_at AS resetAt`,
    )
    .get(key, resetAt, now, now, resetAt) as { count: number; resetAt: number };
  db.prepare("DELETE FROM app_rate_limit_buckets WHERE reset_at <= ?").run(now);
  return { limited: row.count > policy.limit, retryAfter: Math.max(1, Math.ceil((row.resetAt - now) / 1000)) };
}

export function proxy(request: NextRequest) {
  if (!MUTATION_METHODS.has(request.method)) return NextResponse.next();

  // Provider webhooks are authenticated by provider signatures rather than
  // browser Origin metadata and never rely on cookies.
  const isProviderWebhook =
    /^\/api\/shop\/payments\/[^/]+\/webhook\/?$/.test(request.nextUrl.pathname) ||
    /^\/api\/gopro\/webhook\/?$/.test(request.nextUrl.pathname);
  if (!isProviderWebhook && !hasValidMutationOrigin(request)) {
    return NextResponse.json(
      { error: "Mutation rejected: cross-origin or ambiguous request metadata" },
      { status: 403 },
    );
  }

  if (isProviderWebhook) {
    // Never consume a shared pre-signature bucket for provider webhooks: junk
    // unauthenticated posts would otherwise be able to make genuine signed
    // Stripe/GO PRO retries receive 429. The webhook routes reject bad
    // signatures cheaply and enforce strict streaming byte/time body caps.
    // They do not use cookies or ambient authority, so CSRF origin metadata is
    // intentionally not applicable here.
    return NextResponse.next();
  }

  const identity = mutationIdentity(request);
  if (!identity) {
    return NextResponse.json(
      { error: "Mutation protection is unavailable because the trusted edge proxy proof is missing" },
      { status: 503 },
    );
  }
  const result = throttle(request, identity);
  if (result.limited) {
    return NextResponse.json(
      { error: "Too many mutation requests. Wait before retrying." },
      { status: 429, headers: { "retry-after": String(result.retryAfter) } },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};

import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getAdminOverviewMetrics } from "@/lib/shop/dashboard";
import { getAliExpressAdapterState } from "@/lib/suppliers/aliexpress";
import { getDb } from "@/lib/db";
import { checkoutPubliclyEnabled } from "@/lib/shop/payments";

export const metadata: Metadata = { title: "Overview" };
export const dynamic = "force-dynamic";

function money(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

function amounts(rows: Array<{ amountMinor: number; currency: string }>): string {
  if (rows.length === 0) return "—";
  return rows.map((row) => money(row.amountMinor, row.currency)).join(" · ");
}

export default async function AdminOverviewPage() {
  const actor = await requireAdmin();
  const metrics = getAdminOverviewMetrics(actor);
  const state = getAliExpressAdapterState();
  const db = getDb();
  const countRows = (sql: string) => Number((db.prepare(sql).get() as { count: number }).count);
  const operationalMissingEnv = [
    "SHOP_DATA_ENCRYPTION_KEY",
    "SHOP_SESSION_SECRET",
    "ADMIN_USER_IDS",
    "APP_BASE_URL",
    "RESEND_API_KEY",
    "ORDERS_FROM_EMAIL",
    "ADMIN_ORDER_EMAIL",
  ].filter((name) => !process.env[name]);
  const trustedEdgeConfigured = Boolean(process.env.SHOP_TRUSTED_PROXY_TOKEN);
  const checkoutEnabled = checkoutPubliclyEnabled();
  const emptyOperatingConfiguration = [
    countRows("SELECT COUNT(*) AS count FROM shop_pricing_rules WHERE active = 1") === 0 ? "active pricing rule" : null,
    countRows("SELECT COUNT(*) AS count FROM shop_fx_rates WHERE active = 1") === 0 ? "audited FX rate" : null,
    countRows("SELECT COUNT(*) AS count FROM shop_shipping_zones WHERE active = 1") === 0 ? "active shipping zone" : null,
    countRows("SELECT COUNT(*) AS count FROM shop_shipping_rates WHERE active = 1") === 0 ? "active customer shipping rate" : null,
    countRows("SELECT COUNT(*) AS count FROM shop_products WHERE status = 'published'") === 0 ? "verified published supplier inventory" : null,
  ].filter((value): value is string => Boolean(value));

  const stats = [
    { label: "Orders", value: String(metrics.orders.total), href: "/admin/orders" },
    { label: "Awaiting payment", value: String(metrics.orders.pendingPayment), href: "/admin/orders" },
    { label: "Fulfillment in progress", value: String(metrics.orders.fulfillmentInProgress), href: "/admin/orders" },
    { label: "Delivered", value: String(metrics.orders.delivered), href: "/admin/orders" },
    { label: "Published products", value: String(metrics.products.published), href: "/admin/products" },
    { label: "Products pending review", value: String(metrics.products.pendingApproval), href: "/admin/products/approval" },
    { label: "Registered users", value: String(metrics.customers.totalRegistered), href: "/admin/customers" },
    { label: "Ordering customers", value: String(metrics.customers.orderingCustomers), href: "/admin/customers" },
    { label: "Open community reports", value: String(metrics.moderation.openReports), href: "/admin/moderation" },
    { label: "Outbox queued/failed", value: `${metrics.emails.pendingOutbox}/${metrics.emails.failedOutbox}`, href: "/admin/emails" },
    { label: "Payments needing review", value: String(metrics.payments.manualReviewPending), href: "/admin/orders" },
  ];

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
        <div className="admin-card p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Net revenue after verified refunds</p>
          <p className="mt-2 text-3xl font-black text-zinc-950">{amounts(metrics.revenue)}</p>
          <p className="admin-muted mt-1 text-xs">Original order totals minus provider-verified refunds; excludes payment fees. No supplier economics are public.</p>
        </div>
        <div className="admin-card p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Product-line contribution (private)</p>
          <p className="mt-2 text-3xl font-black text-zinc-950">{amounts(metrics.productLineContribution)}</p>
          <p className="admin-muted mt-1 text-xs">
            Item selling prices minus order-time supplier product/shipping/other costs. Excludes customer shipping,
            payment fees, refunds, taxes and operating costs. {metrics.contributionCoverage.pricedItems} lines priced,{" "}
            {metrics.contributionCoverage.unpricedItems} lines without convertible supplier cost data.
          </p>
        </div>
      </section>

      <section className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="admin-card block p-5 transition hover:border-zinc-950/30">
            <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">{stat.label}</p>
            <p className="mt-2 text-3xl font-black text-zinc-950">{stat.value}</p>
          </Link>
        ))}
      </section>

      <section className="admin-card mt-4 border-zinc-950/15 bg-zinc-50 p-6">
        <h2 className="text-xl font-black">Production readiness checklist</h2>
        <p className="admin-muted mt-2 max-w-4xl text-sm leading-6">
          Names only are shown; no secret values are exposed. Missing items fail closed rather than being simulated.
        </p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-zinc-950/10 bg-white p-4">
            <p className="font-black text-zinc-950">Missing server configuration</p>
            <p className="admin-muted mt-2 text-sm">{operationalMissingEnv.length ? operationalMissingEnv.join(", ") : "None of the checked required names are missing."}</p>
          </div>
          <div className="rounded-xl border border-zinc-950/10 bg-white p-4">
            <p className="font-black text-zinc-950">Missing operating data</p>
            <p className="admin-muted mt-2 text-sm">{emptyOperatingConfiguration.length ? emptyOperatingConfiguration.join(", ") : "Checked pricing, FX, shipping and inventory records exist."}</p>
          </div>
          <div className="rounded-xl border border-zinc-950/10 bg-white p-4 lg:col-span-2">
            <p className="font-black text-zinc-950">Mutation edge identity</p>
            <p className="admin-muted mt-2 text-sm">
              {trustedEdgeConfigured
                ? "Trusted-edge token configured. The reverse proxy must still strip client forwarding/trust headers and inject the real socket IP."
                : "No trusted-edge token configured. Production mutations fail closed unless the owner explicitly opts into unsafe direct local mode; internet deployment requires a real edge injecting SHOP_TRUSTED_PROXY_TOKEN. Packaged Electron supplies this internally."}
            </p>
          </div>
        </div>
      </section>

      <section className="admin-card mt-6 border-amber-300 bg-amber-50 p-6 text-amber-950">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-black">Payment-provider launch gate</h2>
          <span className="admin-chip border-amber-300 bg-white text-amber-900">{checkoutEnabled ? "checkout enabled" : "checkout disabled"}</span>
        </div>
        <p className="mt-3 max-w-4xl text-sm leading-6">
          Sri Lanka provider investigation is documented in <code className="rounded bg-white px-1">docs/payment-provider-investigation-sri-lanka.md</code>.
          Stripe availability for a Sri-Lanka-domiciled merchant is not confirmed from the checked public availability content; PayHere and Verifone/2Checkout
          remain unverified candidates requiring direct underwriting confirmation. {checkoutEnabled
            ? "The server launch gate is currently enabled; continue monitoring webhook reconciliation, refunds, payout fees and reserve behavior."
            : "Real customer ordering stays disabled until written merchant approval, sandbox webhook/reconciliation/refund tests and a final owner-approved live-payment test exist."}
        </p>
      </section>

      <section className="mt-6 grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="admin-card p-6">
          <span className="admin-chip">Manual compliant workflow active</span>
          <h2 className="mt-4 text-2xl font-black tracking-tight">Operations</h2>
          <p className="admin-muted mt-3 max-w-3xl text-sm leading-6">
            Products stay hidden publicly until content rights, authenticity/IP review, approval and publication are
            complete. Orders cannot be marked paid manually — only provider-verified payment events move them. Supplier
            purchasing is a manual checklist workflow after verified payment.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/admin/products/import" className="admin-button">Import verified product</Link>
            <Link href="/admin/products" className="admin-button admin-button-secondary">Product economics</Link>
            <Link href="/admin/products/approval" className="admin-button admin-button-secondary">Approval queue</Link>
            <Link href="/admin/orders" className="admin-button admin-button-secondary">Orders &amp; fulfillment</Link>
            <Link href="/admin/pricing" className="admin-button admin-button-secondary">Pricing &amp; currency</Link>
            <Link href="/admin/suppliers" className="admin-button admin-button-secondary">Suppliers</Link>
            <Link href="/admin/content" className="admin-button admin-button-secondary">Content</Link>
            <Link href="/admin/moderation" className="admin-button admin-button-secondary">Moderation</Link>
          </div>
        </div>

        <div className="admin-card p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-black">Official AliExpress API state</h2>
            <span className={`admin-chip ${state.enabled ? "" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
              {state.enabled ? "configured" : "disabled"}
            </span>
          </div>
          <p className="admin-muted mt-3 text-sm leading-6">{state.reason}</p>
          {state.missingConfiguration.length > 0 && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Missing server configuration: {state.missingConfiguration.join(", ")}
            </div>
          )}
          <ol className="admin-muted mt-4 list-decimal space-y-2 pl-5 text-sm">
            {state.requiredApprovalSteps.slice(0, 4).map((step) => <li key={step}>{step}</li>)}
          </ol>
        </div>
      </section>
    </main>
  );
}

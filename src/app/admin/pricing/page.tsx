import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listFxRates, listPricingRules, listShippingZonesAdmin, listAdminProductEconomics } from "@/lib/shop/dashboard";
import { PricingAdminClient } from "@/components/admin/PricingAdminClient";

export const metadata: Metadata = { title: "Pricing & currency" };
export const dynamic = "force-dynamic";

export default async function AdminPricingPage() {
  const actor = await requireAdmin();
  const rules = listPricingRules(actor);
  const fxRates = listFxRates(actor);
  const zones = listShippingZonesAdmin(actor);
  const products = listAdminProductEconomics(actor).map((row) => ({ id: row.productId, title: row.title }));

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-black tracking-tight text-zinc-950">Pricing, currency &amp; shipping configuration</h1>
      <p className="admin-muted mt-1 max-w-3xl text-sm">
        Selling price = supplier cost + supplier shipping + other costs + configured profit, with product-specific rules
        overriding global rules. All calculations and previews on this page are private admin-only data.
      </p>
      <div className="mt-6">
        <PricingAdminClient rules={rules} fxRates={fxRates} zones={zones} products={products} />
      </div>
    </main>
  );
}

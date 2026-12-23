import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { getAliExpressAdapterState } from "@/lib/suppliers/aliexpress";
import { ManualImportForm } from "@/components/admin/ManualImportForm";
import { OfficialAliExpressImportForm } from "@/components/admin/OfficialAliExpressImportForm";
import { listPublicCategories } from "@/lib/shop/storefront";

export const metadata: Metadata = { title: "Add product" };
export const dynamic = "force-dynamic";

export default async function AdminAddProductPage() {
  await requireAdmin();
  const apiState = getAliExpressAdapterState();
  const categories = listPublicCategories().map(({ slug, name }) => ({ slug, name }));

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 max-w-4xl">
        <p className="admin-chip">Add product · paste-and-verify · no scraping</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">Add a verified supplier product</h1>
        <p className="admin-muted mt-3 text-sm leading-6">
          Upload owned or licensed images, enter one individual supplier URL and facts you have personally verified, then save the product.
          Missing scale, manufacturer, delivery or authenticity data must remain blank/unverified rather than being inferred. The product enters
          pending approval and is hidden publicly until rights, authenticity, approval and publication checks pass.
        </p>
      </div>

      <OfficialAliExpressImportForm
        enabled={apiState.enabled}
        reason={apiState.reason}
        missingConfiguration={apiState.missingConfiguration}
        approvalSteps={apiState.requiredApprovalSteps}
        categories={categories}
      />

      <div className="my-6 border-t border-zinc-950/10" />

      <ManualImportForm categories={categories} />
    </main>
  );
}

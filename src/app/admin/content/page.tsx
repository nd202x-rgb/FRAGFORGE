import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listEncyclopediaArticles } from "@/lib/shop/dashboard";
import { ContentAdminClient } from "@/components/admin/ContentAdminClient";

export const metadata: Metadata = { title: "Content" };
export const dynamic = "force-dynamic";

export default async function AdminContentPage() {
  const actor = await requireAdmin();
  const articles = listEncyclopediaArticles(actor);
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-black tracking-tight text-zinc-950">Encyclopedia content</h1>
      <p className="admin-muted mt-1 max-w-3xl text-sm">
        Automotive, anime and fictional-universe articles. The existing FragForge game guides remain untouched;
        these are additive commerce-community encyclopedia entries.
      </p>
      <div className="mt-6">
        <ContentAdminClient articles={articles} />
      </div>
    </main>
  );
}

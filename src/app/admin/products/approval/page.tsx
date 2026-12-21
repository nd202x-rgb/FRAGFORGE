import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listProductApprovalQueue } from "@/lib/shop/admin";
import { ApprovalQueueClient } from "@/components/admin/ApprovalQueueClient";

export const metadata: Metadata = { title: "Approval queue" };
export const dynamic = "force-dynamic";

export default async function ApprovalQueuePage() {
  const actor = await requireAdmin();
  const rows = listProductApprovalQueue(actor);
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <p className="admin-chip">Public visibility is gated</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">Product approval queue</h1>
        <p className="admin-muted mt-3 max-w-4xl text-sm leading-6">
          Manual and future official-API imports remain hidden publicly while pending. Verify facts, image/content rights and
          authenticity/IP evidence before approving and publishing. Rejected or unpublished products cannot appear in public catalog DTOs.
        </p>
      </div>
      <ApprovalQueueClient rows={rows} />
    </main>
  );
}

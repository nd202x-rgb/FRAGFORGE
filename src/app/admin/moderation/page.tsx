import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import {
  listCommunityCommentsAdmin,
  listCommunityPostsAdmin,
  listCommunityReportsAdmin,
  listCommunityUsersAdmin,
} from "@/lib/shop/dashboard";
import { ModerationAdminClient } from "@/components/admin/ModerationAdminClient";

export const metadata: Metadata = { title: "Moderation" };
export const dynamic = "force-dynamic";

export default async function AdminModerationPage() {
  const actor = await requireAdmin();
  const reports = listCommunityReportsAdmin(actor);
  const posts = listCommunityPostsAdmin(actor);
  const comments = listCommunityCommentsAdmin(actor);
  const users = listCommunityUsersAdmin(actor);
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-black tracking-tight text-zinc-950">Community moderation</h1>
      <p className="admin-muted mt-1 max-w-3xl text-sm">
        Review every collector-community post and comment, process reports, and manage collector participation
        restrictions. Every action is written to the moderation audit log with the acting moderator. Private direct
        messages are never exposed here.
      </p>
      <div className="mt-6">
        <ModerationAdminClient reports={reports} posts={posts} comments={comments} users={users} />
      </div>
    </main>
  );
}

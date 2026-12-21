"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface ReportRow {
  id: number;
  targetType: string;
  targetId: number;
  reason: string;
  details: string;
  status: string;
  reporterUsername: string;
  createdAt: string;
  targetPreview: string | null;
  targetStatus: string | null;
}

interface PostRow {
  id: number;
  title: string;
  body: string;
  status: string;
  username: string;
  userId: number;
  createdAt: string;
  commentCount: number;
  reportCount: number;
}

interface CommentRow {
  id: number;
  postId: number;
  postTitle: string;
  body: string;
  status: string;
  username: string;
  userId: number;
  createdAt: string;
  reportCount: number;
}

interface UserRow {
  id: number;
  username: string;
  role: string;
  restrictionStatus: string;
  restrictionReason: string;
  postCount: number;
  commentCount: number;
  reportCount: number;
  createdAt: string;
}

type ContentAction = "hide" | "remove" | "restore" | "lock";
type UserAction = "mute" | "unmute" | "ban" | "unban";

async function call(url: string, method: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  return { ok: response.ok, message: response.ok ? "Done" : json.error ?? "Request failed" };
}

export function ModerationAdminClient({
  reports,
  posts,
  comments,
  users,
}: {
  reports: ReportRow[];
  posts: PostRow[];
  comments: CommentRow[];
  users: UserRow[];
}) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<{ ok: boolean; message: string }>) {
    setBusy(true);
    const result = await action();
    setNotice(result.message);
    setBusy(false);
    if (result.ok) router.refresh();
  }

  function moderationReason(action: string): string {
    return window.prompt(`Reason for ${action} (recorded in moderation log)`) ?? "";
  }

  function moderateReport(
    report: ReportRow,
    action: ContentAction | UserAction,
  ) {
    const reason = moderationReason(action);
    void run(() =>
      call("/api/admin/moderation/actions", "POST", {
        reportId: report.id,
        targetType: report.targetType,
        targetId: report.targetId,
        action,
        reason,
      }),
    );
  }

  function moderateContent(targetType: "post" | "comment", targetId: number, action: ContentAction) {
    const reason = moderationReason(action);
    void run(() =>
      call("/api/admin/moderation/actions", "POST", {
        targetType,
        targetId,
        action,
        reason,
      }),
    );
  }

  function moderateUser(targetUserId: number, action: UserAction) {
    const reason = moderationReason(action);
    void run(() =>
      call("/api/admin/moderation/actions", "POST", {
        targetType: "user",
        targetId: targetUserId,
        action,
        reason,
      }),
    );
  }

  function contentButtons(targetType: "post" | "comment", targetId: number) {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateContent(targetType, targetId, "hide")}>Hide</button>
        <button className="admin-button admin-button-danger px-2 py-1 text-xs" disabled={busy} onClick={() => moderateContent(targetType, targetId, "remove")}>Remove</button>
        <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateContent(targetType, targetId, "restore")}>Restore</button>
        {targetType === "post" && (
          <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateContent(targetType, targetId, "lock")}>Lock</button>
        )}
      </div>
    );
  }

  function userButtons(userId: number) {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateUser(userId, "mute")}>Mute posting</button>
        <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateUser(userId, "unmute")}>Unmute</button>
        <button className="admin-button admin-button-danger px-2 py-1 text-xs" disabled={busy} onClick={() => moderateUser(userId, "ban")}>Ban participation</button>
        <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateUser(userId, "unban")}>Unban</button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {notice && <p className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-bold">{notice}</p>}

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-zinc-950">Reports</h2>
            <p className="admin-muted text-sm">User-submitted reports awaiting review or already resolved.</p>
          </div>
          <span className="admin-chip">{reports.length} shown</span>
        </div>
        <div className="space-y-4">
          {reports.length === 0 && (
            <div className="admin-card p-8 text-center text-sm text-zinc-500">No community reports. Collector-community posts/comments reported by users appear here.</div>
          )}
          {reports.map((report) => (
            <div key={report.id} className="admin-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <span className="admin-chip">#{report.id} {report.targetType} {report.targetId}</span>
                  <span className={`admin-chip ${report.status === "open" ? "border-amber-300 bg-amber-50 text-amber-800" : ""}`}>{report.status}</span>
                  {report.targetStatus && <span className="admin-chip">{report.targetType === "user" ? "user" : "content"}: {report.targetStatus}</span>}
                </div>
                <p className="admin-muted text-xs">reported by {report.reporterUsername} · {new Date(report.createdAt).toLocaleString()}</p>
              </div>
              <p className="mt-3 text-sm font-bold">{report.reason}</p>
              {report.details && <p className="admin-muted mt-1 text-sm">{report.details}</p>}
              {report.targetPreview && (
                <blockquote className="mt-3 rounded-xl bg-zinc-50 p-3 text-sm leading-6 text-zinc-700">{report.targetPreview}</blockquote>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {report.targetType !== "user" && (
                  <>
                    <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "hide")}>Hide</button>
                    <button className="admin-button admin-button-danger px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "remove")}>Remove</button>
                    <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "restore")}>Restore</button>
                    {report.targetType === "post" && (
                      <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "lock")}>Lock</button>
                    )}
                  </>
                )}
                {report.targetType === "user" && (
                  <>
                    <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "mute")}>Mute collector posting</button>
                    <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "unmute")}>Unmute</button>
                    <button className="admin-button admin-button-danger px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "ban")}>Ban collector participation</button>
                    <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => moderateReport(report, "unban")}>Unban</button>
                  </>
                )}
                <button
                  className="admin-button admin-button-secondary px-2 py-1 text-xs"
                  disabled={busy}
                  onClick={() => run(() => call("/api/admin/moderation/reports", "PATCH", { reportId: report.id, status: "under_review" }))}
                >
                  Mark under review
                </button>
                <button
                  className="admin-button admin-button-secondary px-2 py-1 text-xs"
                  disabled={busy}
                  onClick={() => run(() => call("/api/admin/moderation/reports", "PATCH", { reportId: report.id, status: "dismissed" }))}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-zinc-950">Posts</h2>
            <p className="admin-muted text-sm">Every collector post, including unreported posts.</p>
          </div>
          <span className="admin-chip">{posts.length} shown</span>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {posts.length === 0 && <div className="admin-card p-8 text-center text-sm text-zinc-500 lg:col-span-2">No collector posts yet.</div>}
          {posts.map((post) => (
            <article key={post.id} className="admin-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="admin-chip">#{post.id}</span>
                <span className="admin-chip">{post.status}</span>
                <span className="admin-chip">{post.commentCount} comments</span>
                <span className="admin-chip">{post.reportCount} reports</span>
              </div>
              <h3 className="mt-3 text-lg font-black text-zinc-950">{post.title}</h3>
              <p className="admin-muted mt-1 text-xs">@{post.username} · {new Date(post.createdAt).toLocaleString()}</p>
              <p className="mt-3 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl bg-zinc-50 p-3 text-sm leading-6 text-zinc-700">{post.body}</p>
              {contentButtons("post", post.id)}
            </article>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-zinc-950">Comments</h2>
            <p className="admin-muted text-sm">Every collector comment, including unreported comments.</p>
          </div>
          <span className="admin-chip">{comments.length} shown</span>
        </div>
        <div className="space-y-3">
          {comments.length === 0 && <div className="admin-card p-8 text-center text-sm text-zinc-500">No collector comments yet.</div>}
          {comments.map((comment) => (
            <article key={comment.id} className="admin-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="admin-chip">#{comment.id}</span>
                <span className="admin-chip">{comment.status}</span>
                <span className="admin-chip">post #{comment.postId}: {comment.postTitle}</span>
                <span className="admin-chip">{comment.reportCount} reports</span>
              </div>
              <p className="admin-muted mt-2 text-xs">@{comment.username} · {new Date(comment.createdAt).toLocaleString()}</p>
              <p className="mt-3 whitespace-pre-wrap rounded-xl bg-zinc-50 p-3 text-sm leading-6 text-zinc-700">{comment.body}</p>
              {contentButtons("comment", comment.id)}
            </article>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-zinc-950">User moderation</h2>
            <p className="admin-muted text-sm">
              Collector-community participation restrictions only. Existing squads, groups and private direct messages are not altered or exposed here.
            </p>
          </div>
          <span className="admin-chip">{users.length} shown</span>
        </div>
        <div className="admin-card overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-950/10 text-xs uppercase tracking-wider text-zinc-500">
                <th className="px-3 py-2">User</th>
                <th className="px-3 py-2">Restriction</th>
                <th className="px-3 py-2">Posts</th>
                <th className="px-3 py-2">Comments</th>
                <th className="px-3 py-2">Reports</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-zinc-500">No collector-community users to moderate yet.</td></tr>}
              {users.map((user) => (
                <tr key={user.id} className="border-b border-zinc-950/5 align-top last:border-0">
                  <td className="px-3 py-3">
                    <p className="font-black">@{user.username}</p>
                    <p className="admin-muted text-xs">{user.role} · joined {new Date(user.createdAt).toLocaleDateString()}</p>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`admin-chip ${user.restrictionStatus !== "unrestricted" ? "border-amber-300 bg-amber-50 text-amber-800" : ""}`}>{user.restrictionStatus}</span>
                    {user.restrictionReason && <p className="admin-muted mt-1 max-w-48 text-xs">{user.restrictionReason}</p>}
                  </td>
                  <td className="px-3 py-3 font-bold">{user.postCount}</td>
                  <td className="px-3 py-3 font-bold">{user.commentCount}</td>
                  <td className="px-3 py-3 font-bold">{user.reportCount}</td>
                  <td className="px-3 py-3">{userButtons(user.id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

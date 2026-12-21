"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

async function parseResponse(response: Response): Promise<string | null> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  return response.ok ? null : payload.error ?? "Request failed";
}

export function CommunityPostForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setMessage(null);
    const response = await fetch("/api/community/posts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: String(data.get("title") ?? ""), body: String(data.get("body") ?? "") }),
    });
    const error = await parseResponse(response);
    setBusy(false);
    if (error) {
      setMessage(error);
      return;
    }
    form.reset();
    setMessage("Post published to the collector community.");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="panel mt-6 p-5">
      <h2 className="text-xl font-extrabold text-white">Start a collector discussion</h2>
      <p className="mt-1 text-sm text-mist">Share display setups, authenticity questions, collection care or comparison experience. Do not post supplier-cost negotiations or private order data.</p>
      <div className="mt-4 grid gap-3">
        <input name="title" required minLength={3} maxLength={240} placeholder="Discussion title" className="w-full rounded-lg border border-edge bg-void/70 px-3 py-2.5 text-sm text-white outline-none focus:border-neon" />
        <textarea name="body" required minLength={1} maxLength={20000} rows={5} placeholder="What are you collecting, comparing or trying to verify?" className="w-full rounded-lg border border-edge bg-void/70 px-3 py-2.5 text-sm text-white outline-none focus:border-neon" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button disabled={busy} className="rounded-lg bg-neon px-4 py-2 text-sm font-bold text-void transition hover:shadow-[0_0_20px_rgba(255,122,26,0.35)] disabled:opacity-50">
          {busy ? "Publishing…" : "Publish post"}
        </button>
        {message && <p className="text-sm text-mist">{message}</p>}
      </div>
    </form>
  );
}

export function CommunityCommentForm({ postId, disabled }: { postId: number; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setMessage(null);
    const response = await fetch(`/api/community/posts/${postId}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: String(data.get("body") ?? "") }),
    });
    const error = await parseResponse(response);
    setBusy(false);
    if (error) {
      setMessage(error);
      return;
    }
    form.reset();
    setMessage("Comment posted.");
    router.refresh();
  }

  if (disabled) {
    return <p className="panel mt-5 p-4 text-sm text-mist">This discussion is locked by moderators. Existing public comments remain readable, but new comments are closed.</p>;
  }

  return (
    <form onSubmit={submit} className="panel mt-5 p-4">
      <label className="block text-sm font-bold text-white" htmlFor={`comment-${postId}`}>Add a collector comment</label>
      <textarea id={`comment-${postId}`} name="body" required maxLength={5000} rows={4} className="mt-3 w-full rounded-lg border border-edge bg-void/70 px-3 py-2.5 text-sm text-white outline-none focus:border-neon" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button disabled={busy} className="rounded-lg bg-neon px-4 py-2 text-sm font-bold text-void disabled:opacity-50">
          {busy ? "Posting…" : "Post comment"}
        </button>
        {message && <p className="text-sm text-mist">{message}</p>}
      </div>
    </form>
  );
}

export function ReportButton({
  targetType,
  targetId,
  label = "Report",
  className = "",
}: {
  targetType: "post" | "comment" | "user";
  targetId: number;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function report() {
    const reason = window.prompt(`Why are you reporting this ${targetType}? (required)`)?.trim() ?? "";
    if (reason.length < 3) return;
    const details = window.prompt("Optional details for moderators")?.trim() ?? "";
    setBusy(true);
    setMessage(null);
    const response = await fetch("/api/community/reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType, targetId, reason, details }),
    });
    const error = await parseResponse(response);
    setBusy(false);
    setMessage(error ?? "Report received. Moderators can review it in the admin queue.");
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" disabled={busy} onClick={() => void report()} className={`text-xs font-bold text-mist underline decoration-white/20 underline-offset-4 hover:text-white disabled:opacity-50 ${className}`}>
        {busy ? "Reporting…" : label}
      </button>
      {message && <span className="text-xs text-faint">{message}</span>}
    </span>
  );
}

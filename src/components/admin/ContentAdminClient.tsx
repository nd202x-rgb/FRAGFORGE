"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface ArticleRow {
  id: number;
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  status: string;
  publishedAt: string | null;
  updatedAt: string;
}

export function ContentAdminClient({ articles }: { articles: ArticleRow[] }) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ArticleRow | null>(null);
  const [body, setBody] = useState("");

  async function loadArticle(id: number) {
    setBusy(true);
    const response = await fetch(`/api/admin/content/articles/${id}`);
    const json = (await response.json()) as { data?: ArticleRow & { body: string }; error?: string };
    setBusy(false);
    if (response.ok && json.data) {
      setEditing(json.data);
      setBody(json.data.body);
    } else {
      setNotice(json.error ?? "Failed to load article");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const response = await fetch("/api/admin/content/articles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: String(form.get("slug") ?? ""),
        title: String(form.get("title") ?? ""),
        category: String(form.get("category") ?? "automotive"),
        excerpt: String(form.get("excerpt") ?? ""),
        body,
        status: String(form.get("status") ?? "draft"),
      }),
    });
    const json = (await response.json()) as { error?: string };
    setBusy(false);
    setNotice(response.ok ? "Article saved" : json.error ?? "Save failed");
    if (response.ok) {
      setEditing(null);
      setBody("");
      (event.target as HTMLFormElement).reset();
      router.refresh();
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      {notice && <p className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-bold lg:col-span-2">{notice}</p>}
      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Articles</h2>
        <ul className="mt-4 space-y-2">
          {articles.length === 0 && <li className="text-sm text-zinc-500">No articles yet. Create the first encyclopedia entry.</li>}
          {articles.map((article) => (
            <li key={article.id} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3">
              <div>
                <p className="font-bold">{article.title}</p>
                <p className="admin-muted text-xs">
                  /{article.slug} · {article.category.replaceAll("_", " ")} · {article.status}
                  {article.publishedAt ? ` · published ${new Date(article.publishedAt).toLocaleDateString()}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                {article.status === "published" && (
                  <a
                    className="admin-button admin-button-secondary px-2 py-1 text-xs"
                    href={`/encyclopedia/${article.category === "fictional_universe" ? "fictional-universe" : article.category}/${article.slug}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View
                  </a>
                )}
                <button className="admin-button admin-button-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => loadArticle(article.id)}>
                  Edit
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">{editing ? `Edit: ${editing.title}` : "New article"}</h2>
        <p className="admin-muted mt-1 text-sm">
          Slug reuse updates the existing article. Bodies are rendered escaped/sanitized publicly; do not paste untrusted HTML.
        </p>
        <form key={editing?.id ?? "new"} onSubmit={submit} className="mt-4 grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="admin-label">Slug</span>
              <input name="slug" required className="admin-input" defaultValue={editing?.slug ?? ""} placeholder="nissan-gtr-r34" /></label>
            <label className="block"><span className="admin-label">Title</span>
              <input name="title" required className="admin-input" defaultValue={editing?.title ?? ""} /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="admin-label">Category</span>
              <select name="category" className="admin-select" defaultValue={editing?.category ?? "automotive"}>
                <option value="automotive">Automotive</option>
                <option value="anime">Anime</option>
                <option value="fictional_universe">Fictional universe</option>
              </select></label>
            <label className="block"><span className="admin-label">Status</span>
              <select name="status" className="admin-select" defaultValue={editing?.status ?? "draft"}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select></label>
          </div>
          <label className="block"><span className="admin-label">Excerpt</span>
            <input name="excerpt" className="admin-input" defaultValue={editing?.excerpt ?? ""} maxLength={1000} /></label>
          <label className="block"><span className="admin-label">Body</span>
            <textarea className="admin-textarea min-h-64" required value={body} onChange={(event) => setBody(event.target.value)} /></label>
          <div className="flex gap-2">
            <button className="admin-button" disabled={busy}>Save article</button>
            {editing && (
              <button type="button" className="admin-button admin-button-secondary" onClick={() => { setEditing(null); setBody(""); }}>
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

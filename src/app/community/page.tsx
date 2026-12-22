import type { Metadata } from "next";
import Link from "next/link";
import { AuthorAvatar } from "@/components/community/AuthorAvatar";
import { CommunityPostForm, ReportButton } from "@/components/community/CommunityForms";
import { getCurrentUser } from "@/lib/auth";
import { listPublicCommunityPosts } from "@/lib/shop/content";

export const metadata: Metadata = {
  title: "Collector community · FragForge",
  description: "Collector posts, comments, reports and moderation integrated with FragForge squads and messages.",
};
export const dynamic = "force-dynamic";

const EXISTING_COMMUNITY_LINKS = [
  { href: "/squads", title: "Squad rooms", body: "Game chat, voice and video rooms remain unchanged." },
  { href: "/messages", title: "Direct messages", body: "Private conversations stay private and are not exposed in moderation queues." },
  { href: "/groups", title: "Friend groups", body: "Existing group chat continues independently from collector posts." },
  { href: "/connect", title: "Linked accounts", body: "Connect Discord, Steam, Riot and other game identities." },
];

export default async function CommunityPage() {
  const user = await getCurrentUser();
  const posts = listPublicCommunityPosts({ limit: 40 });

  return (
    <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
      <div>
        <span className="chip">Collector community</span>
        <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-end">
          <div>
            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">Collectors, without the noise.</h1>
            <p className="mt-3 max-w-2xl text-mist">
              A moderated collector forum for display setups, authenticity questions, collection care, encyclopedia discussion and public product comparisons.
              It adds to the existing FragForge squad, group and messaging community rather than replacing it.
            </p>
          </div>
          <div className="panel p-4">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-faint">Moderation promise</p>
            <p className="mt-2 text-sm leading-6 text-mist">
              Reports go to authorized administrators. Hidden or removed collector posts disappear publicly. Private direct messages are never surfaced in the moderation screen.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1fr)_330px]">
        <section>
          {user ? (
            <CommunityPostForm />
          ) : (
            <div className="panel mt-6 p-5">
              <h2 className="text-xl font-extrabold text-white">Sign in to post</h2>
              <p className="mt-2 text-sm text-mist">Anyone can read published collector discussions. Posting, commenting and reporting require a FragForge account so moderation decisions can be enforced.</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link href="/login?next=/community" className="rounded-lg bg-neon px-4 py-2 text-sm font-bold text-void">Sign in</Link>
                <Link href="/register" className="rounded-lg border border-edge-bright px-4 py-2 text-sm font-bold text-white">Join free</Link>
              </div>
            </div>
          )}

          <div className="mt-6 space-y-4">
            {posts.length === 0 && (
              <div className="panel p-8 text-center">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-faint">No public posts yet</p>
                <h2 className="mt-3 text-2xl font-extrabold text-white">Start the first collector discussion</h2>
                <p className="mx-auto mt-2 max-w-xl text-sm text-mist">
                  The forum is intentionally empty until real members post. No seeded fake community activity has been created.
                </p>
              </div>
            )}
            {posts.map((post) => (
              <article key={post.id} className="panel panel-hover p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <AuthorAvatar username={post.authorUsername} avatar={post.authorAvatar} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{post.authorUsername}</p>
                      <p className="text-xs text-faint">{new Date(post.createdAt).toLocaleString()}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {post.locked && <span className="chip border-gold/40 text-gold">locked</span>}
                    <span className="chip">{post.commentCount} {post.commentCount === 1 ? "comment" : "comments"}</span>
                  </div>
                </div>
                <Link href={`/community/posts/${post.id}`} className="mt-4 block text-2xl font-extrabold tracking-tight text-white hover:text-neon">
                  {post.title}
                </Link>
                <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm leading-6 text-mist">{post.excerpt}</p>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-4">
                  <Link href={`/community/posts/${post.id}`} className="text-sm font-bold text-neon hover:underline">Read discussion →</Link>
                  {user && <ReportButton targetType="post" targetId={post.id} />}
                </div>
              </article>
            ))}
          </div>
        </section>

        <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
          <div className="panel p-5">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-faint">Existing FragForge community</p>
            <h2 className="mt-2 text-xl font-extrabold text-white">Still here, still intact</h2>
            <div className="mt-4 space-y-3">
              {EXISTING_COMMUNITY_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block rounded-xl border border-edge bg-white/[0.025] p-3 transition hover:border-edge-bright hover:bg-white/[0.045]">
                  <h3 className="text-sm font-extrabold text-white">{link.title}</h3>
                  <p className="mt-1 text-xs leading-5 text-mist">{link.body}</p>
                </Link>
              ))}
            </div>
          </div>

          <div className="panel p-5">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-faint">Collector ecosystem</p>
            <div className="mt-4 grid gap-2">
              <Link href="/shop" className="rounded-lg border border-edge px-3 py-2 text-sm font-bold text-mist hover:border-neon hover:text-white">Verified collectibles shop</Link>
              <Link href="/compare" className="rounded-lg border border-edge px-3 py-2 text-sm font-bold text-mist hover:border-neon hover:text-white">Public product comparison</Link>
              <Link href="/encyclopedia" className="rounded-lg border border-edge px-3 py-2 text-sm font-bold text-mist hover:border-neon hover:text-white">Collector encyclopedias</Link>
              <Link href="/wishlist" className="rounded-lg border border-edge px-3 py-2 text-sm font-bold text-mist hover:border-neon hover:text-white">Wishlist</Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

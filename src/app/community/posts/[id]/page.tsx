import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthorAvatar } from "@/components/community/AuthorAvatar";
import { CommunityCommentForm, ReportButton } from "@/components/community/CommunityForms";
import { getCurrentUser } from "@/lib/auth";
import { getPublicCommunityPost } from "@/lib/shop/content";
import { communityPathId } from "@/lib/shop/community-api";

export const dynamic = "force-dynamic";

async function resolvePost(props: PageProps<"/community/posts/[id]">) {
  const { id } = await props.params;
  return getPublicCommunityPost(communityPathId(id));
}

export async function generateMetadata(props: PageProps<"/community/posts/[id]">): Promise<Metadata> {
  const post = await resolvePost(props).catch(() => null);
  if (!post) return {};
  return { title: `${post.title} · Collector community`, description: post.body.slice(0, 160) };
}

export default async function CommunityPostPage(props: PageProps<"/community/posts/[id]">) {
  const post = await resolvePost(props).catch(() => null);
  if (!post) notFound();
  const user = await getCurrentUser();

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href="/community" className="text-mist hover:text-white">Collector community</Link>
        <span className="text-faint">/</span>
        <span className="font-bold text-white">{post.title}</span>
      </div>

      <article className="panel mt-6 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <AuthorAvatar username={post.authorUsername} avatar={post.authorAvatar} size="h-11 w-11" />
            <div>
              <p className="font-extrabold text-white">{post.authorUsername}</p>
              <p className="text-xs text-faint">{new Date(post.createdAt).toLocaleString()}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {post.locked && <span className="chip border-gold/40 text-gold">locked by moderators</span>}
            <span className="chip">{post.commentCount} public {post.commentCount === 1 ? "comment" : "comments"}</span>
          </div>
        </div>
        <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">{post.title}</h1>
        <div className="mt-5 whitespace-pre-line text-sm leading-7 text-mist sm:text-base sm:leading-8">{post.body}</div>
        {user && (
          <div className="mt-6 flex flex-wrap gap-4 border-t border-edge pt-4">
            <ReportButton targetType="post" targetId={post.id} label="Report post" />
            {post.authorUserId !== user.id && <ReportButton targetType="user" targetId={post.authorUserId} label="Report author" />}
          </div>
        )}
      </article>

      <section className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-faint">Discussion</p>
            <h2 className="mt-1 text-2xl font-extrabold text-white">Comments</h2>
          </div>
          <Link href="/encyclopedia" className="text-sm font-bold text-neon hover:underline">Research in the encyclopedias →</Link>
        </div>

        <div className="mt-5 space-y-4">
          {post.comments.length === 0 && <p className="panel p-5 text-sm text-mist">No public comments yet.</p>}
          {post.comments.map((comment) => (
            <article key={comment.id} className="panel p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <AuthorAvatar username={comment.authorUsername} avatar={comment.authorAvatar} />
                  <div>
                    <p className="text-sm font-bold text-white">{comment.authorUsername}</p>
                    <p className="text-xs text-faint">{new Date(comment.createdAt).toLocaleString()}</p>
                  </div>
                </div>
                {user && <ReportButton targetType="comment" targetId={comment.id} />}
              </div>
              <p className="mt-3 whitespace-pre-line text-sm leading-6 text-mist">{comment.body}</p>
            </article>
          ))}
        </div>

        {user ? (
          <CommunityCommentForm postId={post.id} disabled={post.locked} />
        ) : (
          <div className="panel mt-5 p-4">
            <p className="text-sm text-mist">Sign in to comment or report content.</p>
            <Link href={`/login?next=/community/posts/${post.id}`} className="mt-3 inline-block rounded-lg bg-neon px-4 py-2 text-sm font-bold text-void">Sign in</Link>
          </div>
        )}
      </section>
    </div>
  );
}

import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

export type EncyclopediaCategory = "automotive" | "anime" | "fictional_universe";

export const ENCYCLOPEDIA_SECTIONS: Record<
  EncyclopediaCategory,
  { path: string; label: string; shortLabel: string; description: string }
> = {
  automotive: {
    path: "automotive",
    label: "Automotive encyclopedia",
    shortLabel: "Automotive",
    description: "Scale guides, miniature-car casting knowledge, authenticity checks and collector care for automotive collectibles.",
  },
  anime: {
    path: "anime",
    label: "Anime encyclopedia",
    shortLabel: "Anime",
    description: "Figure types, quality signals, display practices and preservation guidance for anime collectors.",
  },
  fictional_universe: {
    path: "fictional-universe",
    label: "Fictional universe encyclopedia",
    shortLabel: "Fictional universes",
    description: "Film, anime and game vehicle/replica context with careful attention to evidence, licensing and screen accuracy.",
  },
};

export function encyclopediaCategoryFromPath(path: string): EncyclopediaCategory | null {
  if (path === "automotive") return "automotive";
  if (path === "anime") return "anime";
  if (path === "fictional-universe") return "fictional_universe";
  return null;
}

export interface PublicEncyclopediaArticleSummary {
  id: number;
  slug: string;
  title: string;
  category: EncyclopediaCategory;
  excerpt: string;
  publishedAt: string | null;
  updatedAt: string;
}

export interface PublicEncyclopediaArticle extends PublicEncyclopediaArticleSummary {
  body: string;
}

function articleSummary(row: {
  id: number;
  slug: string;
  title: string;
  category: EncyclopediaCategory;
  excerpt: string;
  publishedAt: string | null;
  updatedAt: string;
}): PublicEncyclopediaArticleSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    category: row.category,
    excerpt: row.excerpt,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  };
}

export function listPublishedEncyclopediaArticles(options: {
  category?: EncyclopediaCategory;
  limit?: number;
  db?: DatabaseSync;
} = {}): PublicEncyclopediaArticleSummary[] {
  const db = options.db ?? getDb();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const rows = options.category
    ? db
        .prepare(
          `SELECT id, slug, title, category, excerpt, published_at AS publishedAt, updated_at AS updatedAt
           FROM encyclopedia_articles
           WHERE status = 'published' AND category = ?
           ORDER BY COALESCE(published_at, updated_at) DESC, id DESC LIMIT ?`,
        )
        .all(options.category, limit)
    : db
        .prepare(
          `SELECT id, slug, title, category, excerpt, published_at AS publishedAt, updated_at AS updatedAt
           FROM encyclopedia_articles
           WHERE status = 'published'
           ORDER BY COALESCE(published_at, updated_at) DESC, id DESC LIMIT ?`,
        )
        .all(limit);
  return (rows as unknown as PublicEncyclopediaArticleSummary[]).map(articleSummary);
}

export function encyclopediaCategoryCounts(db: DatabaseSync = getDb()): Record<EncyclopediaCategory, number> {
  const rows = db
    .prepare(
      `SELECT category, COUNT(*) AS count FROM encyclopedia_articles
       WHERE status = 'published' GROUP BY category`,
    )
    .all() as Array<{ category: EncyclopediaCategory; count: number }>;
  return {
    automotive: rows.find((row) => row.category === "automotive")?.count ?? 0,
    anime: rows.find((row) => row.category === "anime")?.count ?? 0,
    fictional_universe: rows.find((row) => row.category === "fictional_universe")?.count ?? 0,
  };
}

export function getPublishedEncyclopediaArticle(
  category: EncyclopediaCategory,
  slug: string,
  db: DatabaseSync = getDb(),
): PublicEncyclopediaArticle | null {
  const row = db
    .prepare(
      `SELECT id, slug, title, category, excerpt, body, published_at AS publishedAt, updated_at AS updatedAt
       FROM encyclopedia_articles
       WHERE status = 'published' AND category = ? AND slug = ?`,
    )
    .get(category, slug) as PublicEncyclopediaArticle | undefined;
  return row ?? null;
}

const articleSchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180),
  title: z.string().trim().min(3).max(240),
  category: z.enum(["automotive", "anime", "fictional_universe"]),
  excerpt: z.string().trim().max(1000).default(""),
  body: z.string().trim().min(1).max(100_000),
  status: z.enum(["draft", "published", "archived"]).default("draft"),
});

/** Creates or updates an encyclopedia article; public rendering never injects this plaintext as HTML. */
export function upsertEncyclopediaArticle(
  input: z.input<typeof articleSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): number {
  assertAdmin(actor);
  const parsed = articleSchema.parse(input);
  db.prepare(
    `INSERT INTO encyclopedia_articles (slug, title, category, excerpt, body, status, author_user_id, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)
     ON CONFLICT(slug) DO UPDATE SET
       title = excluded.title,
       category = excluded.category,
       excerpt = excluded.excerpt,
       body = excluded.body,
       status = excluded.status,
       author_user_id = excluded.author_user_id,
       published_at = CASE
         WHEN excluded.status = 'published' AND encyclopedia_articles.published_at IS NULL THEN datetime('now')
         WHEN excluded.status != 'published' THEN NULL
         ELSE encyclopedia_articles.published_at
       END,
       updated_at = datetime('now')`,
  ).run(
    parsed.slug,
    parsed.title,
    parsed.category,
    parsed.excerpt,
    parsed.body,
    parsed.status,
    actor.id,
    parsed.status,
  );
  const row = db.prepare("SELECT id FROM encyclopedia_articles WHERE slug = ?").get(parsed.slug) as { id: number };
  return row.id;
}

export interface PublicCommunityPostSummary {
  id: number;
  title: string;
  excerpt: string;
  status: "published" | "locked";
  locked: boolean;
  authorUserId: number;
  authorUsername: string;
  authorAvatar: string | null;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCommunityComment {
  id: number;
  body: string;
  authorUserId: number;
  authorUsername: string;
  authorAvatar: string | null;
  createdAt: string;
}

export interface PublicCommunityPost extends Omit<PublicCommunityPostSummary, "excerpt"> {
  body: string;
  comments: PublicCommunityComment[];
}

export function listPublicCommunityPosts(options: {
  limit?: number;
  db?: DatabaseSync;
} = {}): PublicCommunityPostSummary[] {
  const db = options.db ?? getDb();
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  return db
    .prepare(
      `SELECT p.id, p.title, substr(p.body, 1, 520) AS excerpt, p.status,
              CASE WHEN p.status = 'locked' THEN 1 ELSE 0 END AS lockedInt,
              u.id AS authorUserId, u.username AS authorUsername, u.avatar AS authorAvatar,
              (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id AND c.status = 'published') AS commentCount,
              p.created_at AS createdAt, p.updated_at AS updatedAt
       FROM community_posts p
       JOIN users u ON u.id = p.user_id
       WHERE p.status IN ('published','locked')
       ORDER BY p.id DESC LIMIT ?`,
    )
    .all(limit)
    .map((row) => {
      const value = row as Omit<PublicCommunityPostSummary, "status" | "locked"> & { lockedInt: number };
      return {
        id: value.id,
        title: value.title,
        excerpt: value.excerpt,
        status: value.lockedInt ? "locked" : "published",
        locked: value.lockedInt === 1,
        authorUserId: value.authorUserId,
        authorUsername: value.authorUsername,
        authorAvatar: value.authorAvatar,
        commentCount: value.commentCount,
        createdAt: value.createdAt,
        updatedAt: value.updatedAt,
      };
    }) as PublicCommunityPostSummary[];
}

export function getPublicCommunityPost(postId: number, db: DatabaseSync = getDb()): PublicCommunityPost | null {
  if (!Number.isSafeInteger(postId) || postId <= 0) return null;
  const post = db
    .prepare(
      `SELECT p.id, p.title, p.body, p.status,
              CASE WHEN p.status = 'locked' THEN 1 ELSE 0 END AS lockedInt,
              u.id AS authorUserId, u.username AS authorUsername, u.avatar AS authorAvatar,
              (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id AND c.status = 'published') AS commentCount,
              p.created_at AS createdAt, p.updated_at AS updatedAt
       FROM community_posts p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND p.status IN ('published','locked')`,
    )
    .get(postId) as (Omit<PublicCommunityPost, "comments" | "status" | "locked"> & { lockedInt: number }) | undefined;
  if (!post) return null;
  const comments = db
    .prepare(
      `SELECT c.id, c.body, u.id AS authorUserId, u.username AS authorUsername, u.avatar AS authorAvatar,
              c.created_at AS createdAt
       FROM community_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.post_id = ? AND c.status = 'published'
       ORDER BY c.id ASC LIMIT 300`,
    )
    .all(postId) as unknown as PublicCommunityComment[];
  return {
    id: post.id,
    title: post.title,
    body: post.body,
    status: post.lockedInt ? "locked" : "published",
    locked: post.lockedInt === 1,
    authorUserId: post.authorUserId,
    authorUsername: post.authorUsername,
    authorAvatar: post.authorAvatar,
    commentCount: post.commentCount,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    comments,
  };
}

function communityRestriction(db: DatabaseSync, userId: number): { status: string; reason: string } | null {
  const row = db
    .prepare("SELECT status, reason FROM community_user_restrictions WHERE user_id = ?")
    .get(userId) as { status: string; reason: string } | undefined;
  return row ?? null;
}

function assertCommunityParticipation(actor: AuthUser, db: DatabaseSync): void {
  const restriction = communityRestriction(db, actor.id);
  if (restriction) {
    throw new Error(
      restriction.status === "banned"
        ? "Your collector-community participation is banned"
        : "Your collector-community posting access is muted",
    );
  }
}

/**
 * Community-appropriate public-safety validation. Collector discussion may
 * mention prices, costs, profit, marketplaces and include reasonable links;
 * those are not private supplier economics by themselves. We reject active
 * markup/protocol abuse, control bytes and link flooding before insertion so
 * a serialization failure can never poison a committed row.
 */
function assertCommunityTextSafe(value: string, label: string): void {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new Error(`${label} contains unsupported control characters`);
  }
  if (/<\s*script\b|javascript\s*:/i.test(value)) {
    throw new Error(`${label} contains unsafe active content`);
  }
  const links = value.match(/(?:https?:\/\/|www\.)/gi)?.length ?? 0;
  if (links > 5) throw new Error(`${label} contains too many links`);
}

const postSchema = z.object({
  title: z.string().trim().min(3).max(240),
  body: z.string().trim().min(1).max(20_000),
});

export function createCommunityPost(
  input: z.input<typeof postSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): number {
  assertCommunityParticipation(actor, db);
  const parsed = postSchema.parse(input);
  assertCommunityTextSafe(parsed.title, "Post title");
  assertCommunityTextSafe(parsed.body, "Post body");
  const result = db
    .prepare("INSERT INTO community_posts (user_id, title, body) VALUES (?, ?, ?)")
    .run(actor.id, parsed.title, parsed.body);
  return Number(result.lastInsertRowid);
}

export function createCommunityComment(options: {
  postId: number;
  body: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): number {
  const db = options.db ?? getDb();
  assertCommunityParticipation(options.actor, db);
  const body = z.string().trim().min(1).max(5000).parse(options.body);
  assertCommunityTextSafe(body, "Comment");
  const post = db
    .prepare("SELECT id FROM community_posts WHERE id = ? AND status = 'published'")
    .get(options.postId);
  if (!post) throw new Error("Community post is not available for comments");
  const result = db
    .prepare("INSERT INTO community_comments (post_id, user_id, body) VALUES (?, ?, ?)")
    .run(options.postId, options.actor.id, body);
  return Number(result.lastInsertRowid);
}

export function reportCommunityContent(options: {
  targetType: "post" | "comment" | "user";
  targetId: number;
  reason: string;
  details?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): number {
  const db = options.db ?? getDb();
  const reason = z.string().trim().min(3).max(240).parse(options.reason);
  const details = z.string().trim().max(4000).default("").parse(options.details ?? "");
  assertCommunityTextSafe(reason, "Report reason");
  assertCommunityTextSafe(details, "Report details");
  if (!Number.isSafeInteger(options.targetId) || options.targetId <= 0) throw new Error("Invalid report target");
  if (options.targetType === "post") {
    const target = db.prepare("SELECT id FROM community_posts WHERE id = ?").get(options.targetId);
    if (!target) throw new Error("Reported post not found");
  } else if (options.targetType === "comment") {
    const target = db.prepare("SELECT id FROM community_comments WHERE id = ?").get(options.targetId);
    if (!target) throw new Error("Reported comment not found");
  } else {
    if (options.targetId === options.actor.id) throw new Error("You cannot report your own account");
    const target = db.prepare("SELECT id FROM users WHERE id = ?").get(options.targetId);
    if (!target) throw new Error("Reported user not found");
  }
  const result = db
    .prepare(
      `INSERT INTO community_reports (reporter_user_id, target_type, target_id, reason, details)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(options.actor.id, options.targetType, options.targetId, reason, details);
  return Number(result.lastInsertRowid);
}

export function moderateCommunityContent(options: {
  reportId: number | null;
  targetType: "post" | "comment";
  targetId: number;
  action: "hide" | "remove" | "restore" | "lock";
  reason?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  assertAdmin(options.actor);
  const table = options.targetType === "post" ? "community_posts" : "community_comments";
  const status =
    options.action === "hide"
      ? "hidden"
      : options.action === "remove"
        ? "removed"
        : options.action === "lock" && options.targetType === "post"
          ? "locked"
          : "published";
  if (options.action === "lock" && options.targetType !== "post") throw new Error("Only posts can be locked");
  const result = db.prepare(`UPDATE ${table} SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(
    status,
    options.targetId,
  );
  if (Number(result.changes) === 0) throw new Error("Moderation target not found");
  db.prepare(
    `INSERT INTO moderation_actions (moderator_user_id, report_id, target_type, target_id, action, reason)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    options.actor.id,
    options.reportId,
    options.targetType,
    options.targetId,
    options.action,
    options.reason ?? "",
  );
  if (options.reportId) {
    db.prepare(
      "UPDATE community_reports SET status = 'resolved', assigned_to = ?, resolved_at = datetime('now') WHERE id = ?",
    ).run(options.actor.id, options.reportId);
  }
}

/** Mutes/bans participation only in the collector posts system; existing squads, groups and DMs are not altered. */
export function setCommunityUserRestriction(options: {
  reportId?: number | null;
  targetUserId: number;
  action: "mute" | "unmute" | "ban" | "unban";
  reason?: string;
  actor: AuthUser;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  assertAdmin(options.actor);
  if (!Number.isSafeInteger(options.targetUserId) || options.targetUserId <= 0) throw new Error("Invalid user");
  if (options.targetUserId === options.actor.id) throw new Error("Administrators cannot restrict their own account");
  const target = db.prepare("SELECT id FROM users WHERE id = ?").get(options.targetUserId);
  if (!target) throw new Error("User not found");

  if (options.action === "mute" || options.action === "ban") {
    db.prepare(
      `INSERT INTO community_user_restrictions (user_id, status, reason, moderator_user_id)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         status = excluded.status,
         reason = excluded.reason,
         moderator_user_id = excluded.moderator_user_id,
         updated_at = datetime('now')`,
    ).run(options.targetUserId, options.action === "mute" ? "muted" : "banned", options.reason ?? "", options.actor.id);
  } else {
    db.prepare("DELETE FROM community_user_restrictions WHERE user_id = ?").run(options.targetUserId);
  }

  db.prepare(
    `INSERT INTO moderation_actions (moderator_user_id, report_id, target_type, target_id, action, reason)
     VALUES (?, ?, 'user', ?, ?, ?)`,
  ).run(
    options.actor.id,
    options.reportId ?? null,
    options.targetUserId,
    options.action,
    options.reason ?? "",
  );
  if (options.reportId) {
    db.prepare(
      "UPDATE community_reports SET status = 'resolved', assigned_to = ?, resolved_at = datetime('now') WHERE id = ?",
    ).run(options.actor.id, options.reportId);
  }
}

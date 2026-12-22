import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const compiledDir = process.env.SHOP_COMPILED_DIR;
if (!compiledDir) throw new Error("SHOP_COMPILED_DIR is required");

const require = createRequire(import.meta.url);
const { getDb } = require(path.join(compiledDir, "lib/db.js"));
const {
  createCommunityComment,
  createCommunityPost,
  encyclopediaCategoryCounts,
  encyclopediaCategoryFromPath,
  getPublicCommunityPost,
  getPublishedEncyclopediaArticle,
  listPublicCommunityPosts,
  listPublishedEncyclopediaArticles,
  moderateCommunityContent,
  reportCommunityContent,
  setCommunityUserRestriction,
  upsertEncyclopediaArticle,
} = require(path.join(compiledDir, "lib/shop/content.js"));
const { assertNoPrivateFields } = require(path.join(compiledDir, "lib/shop/dto.js"));

function insertUser(db, email, username, role = "member") {
  const result = db.prepare("INSERT INTO users (email, username, password_hash, role, pro) VALUES (?, ?, 'test-only', ?, 0)").run(email, username, role);
  return {
    id: Number(result.lastInsertRowid),
    email,
    username,
    pro: 0,
    role,
    avatar: null,
    bio: "",
  };
}

test("encyclopedia seed/manage/read contract and collector community moderation integration", () => {
  const db = getDb();
  const admin = insertUser(db, "owner-content@example.com", "contentowner", "owner");
  const member = insertUser(db, "member-content@example.com", "collectormember");
  const reporter = insertUser(db, "reporter-content@example.com", "collectorreporter");

  const restrictionTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'community_user_restrictions'")
    .get();
  assert.ok(restrictionTable, "collector user restriction table should be migrated");

  assert.equal(encyclopediaCategoryFromPath("automotive"), "automotive");
  assert.equal(encyclopediaCategoryFromPath("anime"), "anime");
  assert.equal(encyclopediaCategoryFromPath("fictional-universe"), "fictional_universe");
  assert.equal(encyclopediaCategoryFromPath("unknown"), null);

  const counts = encyclopediaCategoryCounts(db);
  assert.equal(counts.automotive, 5);
  assert.equal(counts.anime, 5);
  assert.equal(counts.fictional_universe, 5);
  const seeded = getPublishedEncyclopediaArticle("automotive", "understanding-diecast-scales", db);
  assert.ok(seeded);
  assert.match(seeded.body, /independent educational content/i);
  assertNoPrivateFields(seeded);

  const articleId = upsertEncyclopediaArticle(
    {
      slug: "test-collector-storage-basics",
      title: "Collector storage basics",
      category: "anime",
      excerpt: "Draft-first test article.",
      body: "## Storage\nKeep collectibles dry and stable.",
      status: "draft",
    },
    admin,
    db,
  );
  assert.ok(articleId > 0);
  assert.equal(getPublishedEncyclopediaArticle("anime", "test-collector-storage-basics", db), null);
  upsertEncyclopediaArticle(
    {
      slug: "test-collector-storage-basics",
      title: "Collector storage basics",
      category: "anime",
      excerpt: "Published test article.",
      body: "## Storage\nKeep collectibles dry and stable.",
      status: "published",
    },
    admin,
    db,
  );
  assert.equal(getPublishedEncyclopediaArticle("anime", "test-collector-storage-basics", db).title, "Collector storage basics");
  assert.ok(listPublishedEncyclopediaArticles({ category: "anime", db }).some((article) => article.slug === "test-collector-storage-basics"));

  const postId = createCommunityPost(
    { title: "Display case lighting advice", body: "What lighting is safest for painted figures?" },
    member,
    db,
  );
  const commentId = createCommunityComment({ postId, body: "Use low-heat indirect lighting and avoid sunlight.", actor: reporter, db });
  let post = getPublicCommunityPost(postId, db);
  assert.equal(post.title, "Display case lighting advice");
  assert.equal(post.commentCount, 1);
  assert.equal(post.comments[0].authorUsername, "collectorreporter");
  assert.equal(listPublicCommunityPosts({ db })[0].id, postId);
  assertNoPrivateFields(post);

  const postReportId = reportCommunityContent({ targetType: "post", targetId: postId, reason: "Needs moderation review", actor: reporter, db });
  assert.ok(postReportId > 0);
  assert.ok(reportCommunityContent({ targetType: "comment", targetId: commentId, reason: "Test comment report", actor: member, db }) > 0);
  assert.ok(reportCommunityContent({ targetType: "user", targetId: member.id, reason: "Test user report", actor: reporter, db }) > 0);
  assert.throws(
    () => reportCommunityContent({ targetType: "post", targetId: 999999, reason: "Missing target", actor: reporter, db }),
    /not found/i,
  );

  moderateCommunityContent({ reportId: null, targetType: "post", targetId: postId, action: "hide", reason: "test hide", actor: admin, db });
  assert.equal(getPublicCommunityPost(postId, db), null);
  assert.equal(listPublicCommunityPosts({ db }).some((entry) => entry.id === postId), false);

  moderateCommunityContent({ reportId: null, targetType: "post", targetId: postId, action: "restore", reason: "test restore", actor: admin, db });
  assert.equal(getPublicCommunityPost(postId, db).id, postId);

  moderateCommunityContent({ reportId: null, targetType: "post", targetId: postId, action: "lock", reason: "test lock", actor: admin, db });
  post = getPublicCommunityPost(postId, db);
  assert.equal(post.locked, true);
  assert.throws(
    () => createCommunityComment({ postId, body: "Locked comment attempt", actor: reporter, db }),
    /not available/i,
  );

  moderateCommunityContent({ reportId: null, targetType: "comment", targetId: commentId, action: "hide", reason: "test hide comment", actor: admin, db });
  assert.equal(getPublicCommunityPost(postId, db).comments.length, 0);

  setCommunityUserRestriction({ targetUserId: member.id, action: "mute", reason: "test mute", actor: admin, db });
  assert.throws(
    () => createCommunityPost({ title: "Muted account post", body: "This must not post" }, member, db),
    /muted/i,
  );
  setCommunityUserRestriction({ targetUserId: member.id, action: "unmute", reason: "test unmute", actor: admin, db });
  const secondPostId = createCommunityPost({ title: "Restored collector post", body: "Posting works after unmute." }, member, db);
  assert.ok(secondPostId > 0);
  setCommunityUserRestriction({ targetUserId: member.id, action: "ban", reason: "test ban", actor: admin, db });
  assert.throws(
    () => createCommunityComment({ postId: secondPostId, body: "Banned comment attempt", actor: member, db }),
    /banned/i,
  );

  const userRestriction = db.prepare("SELECT status FROM community_user_restrictions WHERE user_id = ?").get(member.id);
  assert.equal(userRestriction.status, "banned");
  const moderationActionCount = db.prepare("SELECT COUNT(*) AS count FROM moderation_actions WHERE target_type = 'user' AND target_id = ?").get(member.id);
  assert.ok(moderationActionCount.count >= 3);
});

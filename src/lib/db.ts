import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { ensureShopSchema } from "./shop/schema";
import { persistentDataDirectory } from "./data-paths";

// node:sqlite is built into Node 22.5+/24 — no native dependency needed.
const configuredDbPath = process.env.FRAGFORGE_DB_PATH;
if (configuredDbPath && !path.isAbsolute(configuredDbPath)) {
  throw new Error("FRAGFORGE_DB_PATH must be an absolute persistent path; relative paths can move into disposable standalone build output");
}
const DB_PATH = configuredDbPath ?? path.join(persistentDataDirectory(), "fragforge.db");

declare global {
  var __fragforgeDb: DatabaseSync | undefined;
}

export function getDb(): DatabaseSync {
  if (!globalThis.__fragforgeDb) {
    // Ensure SQLite journal/WAL files created later are owner-only as well;
    // chmod below also repairs files that predate this hardening.
    process.umask(0o077);
    const dataDirectory = path.dirname(DB_PATH);
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    // The database contains credentials/session digests, customer PII and
    // private supplier economics. Never depend on the process umask.
    chmodSync(dataDirectory, 0o700);
    const db = new DatabaseSync(DB_PATH);
    const databaseName = path.basename(DB_PATH);
    for (const entry of readdirSync(dataDirectory)) {
      if (entry === databaseName || entry.startsWith(databaseName)) {
        try { chmodSync(path.join(dataDirectory, entry), 0o600); } catch { /* best-effort repair */ }
      }
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS linked_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        tag TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (user_id, platform)
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages (room, id);
      CREATE TABLE IF NOT EXISTS dm_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_dm_pair ON dm_messages (sender_id, recipient_id, id);
      CREATE INDEX IF NOT EXISTS idx_dm_recipient ON dm_messages (recipient_id, id);
      CREATE TABLE IF NOT EXISTS dm_reads (
        reader_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        peer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_read_id INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (reader_id, peer_id)
      );
      CREATE TABLE IF NOT EXISTS chat_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS group_members (
        group_id INTEGER NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS group_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        media_url TEXT,
        media_type TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_group_msgs ON group_messages (group_id, id);
      CREATE TABLE IF NOT EXISTS app_security_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS gopro_stripe_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        processed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS app_rate_limit_buckets (
        bucket_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rate_limit_reset ON app_rate_limit_buckets (reset_at);
    `);
    try {
      db.exec("ALTER TABLE sessions ADD COLUMN expires_at_epoch INTEGER");
    } catch {
      /* column already exists */
    }
    try {
      db.exec("ALTER TABLE users ADD COLUMN pro INTEGER NOT NULL DEFAULT 0");
    } catch {
      /* column already exists */
    }
    for (const column of [
      "pro_stripe_customer_id TEXT",
      "pro_stripe_subscription_id TEXT",
      "pro_stripe_checkout_session_id TEXT",
      "pro_activated_at TEXT",
      "pro_revoked_at TEXT",
    ]) {
      try {
        db.exec(`ALTER TABLE users ADD COLUMN ${column}`);
      } catch {
        /* column already exists */
      }
    }
    try {
      db.exec("ALTER TABLE users ADD COLUMN avatar TEXT");
    } catch {
      /* column already exists */
    }
    try {
      db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
    } catch {
      /* column already exists */
    }
    try {
      db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
    } catch {
      /* column already exists */
    }
    for (const table of ["chat_messages", "dm_messages"]) {
      for (const col of ["media_url TEXT", "media_type TEXT"]) {
        try {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`);
        } catch {
          /* column already exists */
        }
      }
    }
    // One-time session rotation: rows created before bearer-token hashing are
    // indistinguishable from digests, so they are expired rather than trusted.
    const sessionMigration = db.prepare("SELECT 1 AS present FROM app_security_migrations WHERE name = 'session-token-digests-v2'").get();
    if (!sessionMigration) {
      db.prepare("DELETE FROM sessions").run();
      db.prepare("INSERT INTO app_security_migrations (name) VALUES ('session-token-digests-v2')").run();
    }
    // Commerce/content schema is additive and migration-versioned. Administrator
    // authorization uses existing owner/admin roles, explicit manual grants or
    // exact numeric ADMIN_USER_IDS; unverified email matching is intentionally
    // not an administrator bootstrap mechanism.
    ensureShopSchema(db);
    globalThis.__fragforgeDb = db;
  }
  return globalThis.__fragforgeDb;
}

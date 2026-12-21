import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "./db";

export const SESSION_COOKIE = "ff_session";
const SESSION_DAYS = 30;

export interface AuthUser {
  id: number;
  email: string;
  username: string;
  pro: number; // 1 once a GO PRO Stripe checkout completes
  role: string; // 'member' | 'owner'
  avatar: string | null;
  bio: string;
}

// PRO access = paid subscription, or the site owner.
export function hasProAccess(user: AuthUser): boolean {
  return user.pro === 1 || user.role === "owner";
}

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function adminUserIdsFromEnvironment(): number[] {
  return (process.env.ADMIN_USER_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^\d+$/.test(value))
    .map((value) => Number(value))
    .filter((value) => Number.isSafeInteger(value) && value > 0);
}

/**
 * Administration is authorization, not navigation hiding. Existing owner-role
 * accounts remain admins; additional administrators require either a stored
 * manual grant or an out-of-band exact numeric ADMIN_USER_IDS grant.
 *
 * Email addresses are deliberately NOT sufficient for administrator bootstrap:
 * registration does not prove mailbox ownership, so an attacker could otherwise
 * claim a configured administrator address first on a fresh deployment. Legacy
 * environment-persisted admin rows are removed by schema migration v4.
 */
export function isAdminUser(user: AuthUser): boolean {
  if (user.role === "owner" || user.role === "admin") return true;
  if (adminUserIdsFromEnvironment().includes(user.id)) return true;
  const row = getDb()
    .prepare("SELECT 1 AS present FROM admin_users WHERE user_id = ?")
    .get(user.id) as { present: number } | undefined;
  return Boolean(row);
}

export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError(401, "Sign in required");
  return user;
}

export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireUser();
  if (!isAdminUser(user)) throw new AuthError(403, "Administrator access required");
  return user;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

let developmentSessionKey: Buffer | null = null;

function sessionHmacKey(): Buffer {
  const configured = process.env.SHOP_SESSION_SECRET ?? process.env.SHOP_DATA_ENCRYPTION_KEY;
  if (configured && configured.length >= 32) return Buffer.from(configured, "utf8");
  if (process.env.NODE_ENV === "production") {
    throw new Error("SHOP_SESSION_SECRET (or SHOP_DATA_ENCRYPTION_KEY) is required in production");
  }
  // Development/test convenience only: an ephemeral process key never written
  // to the database. Restarting a non-production process invalidates sessions.
  developmentSessionKey ??= randomBytes(32);
  return developmentSessionKey;
}

function sessionDigest(token: string): string {
  // Bearer tokens are high-entropy random values. Persist only a keyed HMAC so
  // database/backup disclosure does not disclose live account-takeover tokens
  // or enable offline token-forgery/digest reuse.
  return createHmac("sha256", sessionHmacKey()).update(`fragforge-session:${token}`).digest("hex");
}

export function createSession(userId: number, db = getDb()): { token: string; expiresAt: Date } {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const expiresAtEpoch = Math.floor(expiresAt.getTime() / 1000);
  db
    .prepare("INSERT INTO sessions (token, user_id, expires_at, expires_at_epoch) VALUES (?, ?, ?, ?)")
    .run(sessionDigest(token), userId, expiresAt.toISOString(), expiresAtEpoch);
  return { token, expiresAt };
}

export function isSecureRequest(req: Request): boolean {
  return (
    req.headers.get("x-forwarded-proto") === "https" ||
    new URL(req.url).protocol === "https:"
  );
}

export async function setSessionCookie(
  token: string,
  expiresAt: Date,
  secure: boolean,
): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure,
  });
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  // Use one numeric epoch representation. Mixing ISO text containing 'T' with
  // SQLite datetime text containing a space makes lexicographic expiry checks
  // incorrect for most of the expiry date. Rows from before this migration have
  // no epoch value and fail closed, requiring a fresh sign-in.
  const nowEpoch = Math.floor(Date.now() / 1000);
  const row = getDb()
    .prepare(
      `SELECT u.id, u.email, u.username, u.pro, u.role, u.avatar, u.bio FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at_epoch IS NOT NULL AND s.expires_at_epoch > ?`,
    )
    .get(sessionDigest(token), nowEpoch) as AuthUser | undefined;
  return row ?? null;
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    getDb().prepare("DELETE FROM sessions WHERE token = ?").run(sessionDigest(token));
  }
  jar.delete(SESSION_COOKIE);
}

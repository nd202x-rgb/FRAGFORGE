import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { createSession, hashPassword, isSecureRequest, setSessionCookie } from "@/lib/auth";
import { readBoundedJson } from "@/lib/http-body";

const schema = z.object({
  email: z.string().email().max(200),
  username: z
    .string()
    .min(3)
    .max(24)
    .regex(/^[a-zA-Z0-9_.-]+$/, "Letters, numbers, _ . - only"),
  password: z.string().min(8).max(128),
});

export async function POST(req: Request) {
  const body = await readBoundedJson(req).catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }
  const { email, username, password } = parsed.data;
  const db = getDb();
  const existing = db
    .prepare("SELECT email, username FROM users WHERE email = ? OR username = ?")
    .get(email, username) as { email: string; username: string } | undefined;
  if (existing) {
    const field = existing.email.toLowerCase() === email.toLowerCase() ? "email" : "username";
    return NextResponse.json({ error: `That ${field} is already taken` }, { status: 409 });
  }
  // Registration is atomic. In particular, production session creation can
  // fail closed when the session HMAC secret is absent; the account row must
  // not be permanently committed in that case or a retry would falsely report
  // the email as taken.
  const passwordHash = hashPassword(password);
  db.exec("BEGIN IMMEDIATE");
  let userId = 0;
  let session: { token: string; expiresAt: Date };
  try {
    const result = db
      .prepare("INSERT INTO users (email, username, password_hash) VALUES (?, ?, ?)")
      .run(email, username, passwordHash);
    userId = Number(result.lastInsertRowid);
    session = createSession(userId, db);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    // The pre-insert uniqueness check is only a fast path. A concurrent
    // registration can still win the unique-key race; report that as a normal
    // conflict instead of a partial-account/server error.
    if (error instanceof Error && /UNIQUE constraint failed: users\.(email|username)/i.test(error.message)) {
      const field = /users\.email/i.test(error.message) ? "email" : "username";
      return NextResponse.json({ error: `That ${field} is already taken` }, { status: 409 });
    }
    throw error;
  }
  await setSessionCookie(session.token, session.expiresAt, isSecureRequest(req));
  return NextResponse.json({ data: { id: userId, email, username } });
}

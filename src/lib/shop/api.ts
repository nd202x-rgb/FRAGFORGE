import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireAdmin, type AuthUser } from "../auth";
import { HttpBodyError } from "../http-body";

const ADMIN_NO_STORE = { "Cache-Control": "no-store, private", Vary: "Cookie" } as const;

export async function requireAdminApi(): Promise<
  { actor: AuthUser; response?: never } | { actor?: never; response: NextResponse }
> {
  try {
    return { actor: await requireAdmin() };
  } catch (error) {
    if (error instanceof AuthError) {
      return { response: NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE }) };
    }
    return { response: NextResponse.json({ error: "Administrator authorization failed" }, { status: 403, headers: ADMIN_NO_STORE }) };
  }
}

export function apiErrorResponse(error: unknown): NextResponse {
  if (error instanceof HttpBodyError) {
    return NextResponse.json(
      { error: error.status === 413 ? "Request body is too large" : "Request body timed out" },
      { status: error.status, headers: ADMIN_NO_STORE },
    );
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: "Invalid input", issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) },
      { status: 400, headers: ADMIN_NO_STORE },
    );
  }
  const message = error instanceof Error ? error.message : "Request failed";
  const status = /not found/i.test(message) ? 404 : /require|invalid|must|cannot|blocked|only|\benter\b|\bchoose\b/i.test(message) ? 400 : 500;
  if (status >= 500) {
    console.error("Unexpected admin API failure", error);
    return NextResponse.json(
      { error: "The administration service is temporarily unavailable" },
      { status: 500, headers: ADMIN_NO_STORE },
    );
  }
  return NextResponse.json({ error: message }, { status, headers: ADMIN_NO_STORE });
}

export function integerPathId(value: string, label = "id"): number {
  const id = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid ${label}`);
  return id;
}

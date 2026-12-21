import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser, type AuthUser } from "../auth";
import { assertNoPrivateFields } from "./dto";

export async function requireCommunityApiUser(): Promise<
  { user: AuthUser; response?: never } | { user?: never; response: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) return { response: NextResponse.json({ error: "Sign in required" }, { status: 401 }) };
  return { user };
}

export function communityJson(data: unknown, init?: ResponseInit): NextResponse {
  // Community DTOs use the structural private-commerce key guard only. Their
  // user-generated text is validated by community moderation policy, not by
  // catalog free-text rules that would prohibit ordinary price discussion.
  assertNoPrivateFields(data);
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store, private");
  headers.set("Vary", "Cookie");
  return NextResponse.json({ data }, { ...init, headers });
}

export function communityApiError(error: unknown): NextResponse {
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      {
        error: "Invalid input",
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      { status: 400, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    );
  }
  const message = error instanceof Error ? error.message : "Request failed";
  const status = /not found|not available/i.test(message)
    ? 404
    : /^(Invalid community id|Invalid report target|Invalid user|You cannot report your own account|Community post is not available for comments|Your collector-community participation is banned|Your collector-community posting access is muted|.+ contains unsupported control characters|.+ contains unsafe active content|.+ contains too many links)$/.test(message)
      ? 400
      : null;
  if (status === null) {
    console.error("Unexpected community API failure", error);
    return NextResponse.json(
      { error: "The community service is temporarily unavailable" },
      { status: 500, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
    );
  }
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
  );
}

export function communityPathId(value: string): number {
  const id = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid community id");
  return id;
}

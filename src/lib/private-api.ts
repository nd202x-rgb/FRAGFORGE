import { NextResponse } from "next/server";

/**
 * Central response helper for cookie-authenticated private legacy APIs.
 * Private account, profile and direct-message data must never be shared across
 * users by a downstream or browser heuristic cache.
 */
export function privateJson(data: unknown, init?: ResponseInit): NextResponse {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store, private");
  headers.set("Vary", "Cookie");
  return NextResponse.json(data, { ...init, headers });
}

import { NextResponse } from "next/server";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { persistentUploadsDirectory } from "@/lib/data-paths";
import { readBoundedMultipart } from "@/lib/http-upload";
import { validateImageBytes } from "@/lib/media-validation";
import { boundedBodyErrorResponse, readBoundedJson } from "@/lib/http-body";

const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
// POST multipart/form-data { avatar: File } — uploads a profile picture.
// POST application/json { bio } — updates the profile bio.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }

  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    let form;
    try {
      form = await readBoundedMultipart(req, { maxBytes: MAX_AVATAR_BYTES + 16 * 1024, timeoutMs: 10_000, maxFiles: 1 });
    } catch (error) {
      const bounded = boundedBodyErrorResponse(error);
      if (bounded) return NextResponse.json(await bounded.json(), { status: bounded.status });
      return NextResponse.json({ error: "Malformed upload" }, { status: 400 });
    }
    const file = form.files.find((part) => part.fieldName === "avatar");
    if (!file || file.bytes.byteLength === 0) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (file.bytes.byteLength > MAX_AVATAR_BYTES) {
      return NextResponse.json({ error: "Image must be under 3 MB" }, { status: 400 });
    }
    const validated = validateImageBytes(file.bytes);
    if (!validated) {
      return NextResponse.json({ error: "File bytes are not a valid PNG, JPG, WebP or GIF image" }, { status: 400 });
    }
    const dir = persistentUploadsDirectory("avatars");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const filename = `u${user.id}.${validated.extension}`;
    writeFileSync(path.join(dir, filename), file.bytes, { mode: 0o600 });
    const avatar = `/uploads/avatars/${filename}?v=${Date.now()}`;
    getDb().prepare("UPDATE users SET avatar = ? WHERE id = ?").run(avatar, user.id);
    return NextResponse.json({ avatar });
  }

  const json = (await readBoundedJson(req, { maxBytes: 16 * 1024 }).catch(() => null)) as { bio?: string } | null;
  if (!json || typeof json.bio !== "string") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const bio = json.bio.trim().slice(0, 280);
  getDb().prepare("UPDATE users SET bio = ? WHERE id = ?").run(bio, user.id);
  return NextResponse.json({ bio });
}

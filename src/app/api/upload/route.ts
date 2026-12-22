import { NextResponse } from "next/server";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { persistentUploadsDirectory } from "@/lib/data-paths";
import { getCurrentUser } from "@/lib/auth";
import { readBoundedMultipart } from "@/lib/http-upload";
import { validateChatMediaBytes } from "@/lib/media-validation";
import { boundedBodyErrorResponse } from "@/lib/http-body";

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

// POST multipart/form-data { file } — chat media upload.
// Returns { url, type } to embed in a chat/DM/group message. Client MIME labels
// are never trusted: extension/type are derived solely from validated bytes.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  try {
    const form = await readBoundedMultipart(req, { maxBytes: MAX_BYTES + 16 * 1024, timeoutMs: 20_000, maxFiles: 1 });
    const file = form.files.find((part) => part.fieldName === "file");
    if (!file || file.bytes.byteLength === 0) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (file.bytes.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "File must be under 25 MB" }, { status: 400 });
    }
    const validated = validateChatMediaBytes(file.bytes);
    if (!validated) {
      return NextResponse.json({ error: "File bytes are not a valid supported image, video, audio or PDF" }, { status: 400 });
    }
    const dir = persistentUploadsDirectory("chat");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const filename = `c${user.id}-${Date.now().toString(36)}-${randomBytes(18).toString("hex")}.${validated.extension}`;
    writeFileSync(path.join(dir, filename), file.bytes, { mode: 0o600 });
    return NextResponse.json({ url: `/uploads/chat/${filename}`, type: validated.contentType });
  } catch (error) {
    const bounded = boundedBodyErrorResponse(error);
    if (bounded) return NextResponse.json(await bounded.json(), { status: bounded.status });
    return NextResponse.json({ error: "Malformed upload" }, { status: 400 });
  }
}

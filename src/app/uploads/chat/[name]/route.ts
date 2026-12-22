import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { persistentUploadsDirectory } from "@/lib/data-paths";

const TYPE_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  pdf: "application/pdf",
};

/**
 * Authorization-aware chat media serving. Random object names are defense in
 * depth, not authorization: every private DM/group reference is checked against
 * the current account before bytes are returned. Public lounge/squad media can
 * be cached because it is already intentionally published in a public room.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  const match = /^c(\d+)-[a-z0-9-]+\.(png|jpg|webp|gif|mp4|webm|mp3|ogg|wav|pdf)$/i.exec(name);
  if (!match) {
    return new NextResponse("Not found", { status: 404 });
  }
  const ownerId = Number(match[1]);
  const mediaUrl = `/uploads/chat/${name}`;
  const db = getDb();
  const user = await getCurrentUser();

  const dmRows = db
    .prepare("SELECT sender_id, recipient_id FROM dm_messages WHERE media_url = ? LIMIT 20")
    .all(mediaUrl) as Array<{ sender_id: number; recipient_id: number }>;
  if (dmRows.length > 0) {
    if (!user || !dmRows.some((row) => row.sender_id === user.id || row.recipient_id === user.id)) {
      return new NextResponse("Not found", { status: 404 });
    }
  } else {
    const groupRows = db
      .prepare("SELECT group_id FROM group_messages WHERE media_url = ? LIMIT 20")
      .all(mediaUrl) as Array<{ group_id: number }>;
    if (groupRows.length > 0) {
      if (!user) return new NextResponse("Not found", { status: 404 });
      const member = db
        .prepare(
          `SELECT 1 AS present FROM group_members
           WHERE user_id = ? AND group_id IN (${groupRows.map(() => "?").join(",")}) LIMIT 1`,
        )
        .get(user.id, ...groupRows.map((row) => row.group_id));
      if (!member) return new NextResponse("Not found", { status: 404 });
    } else {
      const publicChat = db.prepare("SELECT 1 AS present FROM chat_messages WHERE media_url = ? LIMIT 1").get(mediaUrl);
      if (!publicChat) {
        // Newly uploaded but not yet attached media is owner-only. This also
        // prevents a recipient from copying an URL into another context before
        // the sender has deliberately posted it there.
        if (!user || user.id !== ownerId) return new NextResponse("Not found", { status: 404 });
      }
    }
  }

  const isPublicRoomMedia = db.prepare("SELECT 1 AS present FROM chat_messages WHERE media_url = ? LIMIT 1").get(mediaUrl);
  const file = path.join(persistentUploadsDirectory("chat"), name);
  try {
    const data = readFileSync(file);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": TYPE_BY_EXT[match[2].toLowerCase()],
        "Cache-Control": isPublicRoomMedia ? "public, max-age=300" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}

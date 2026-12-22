import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { privateJson } from "@/lib/private-api";
import { validateOwnedChatMediaReference } from "@/lib/chat-media";
import { readBoundedJson } from "@/lib/http-body";

const MAX_BODY = 500;
const PAGE = 60;

interface PeerRow {
  id: number;
  username: string;
  avatar: string | null;
  pro: number;
  role: string;
}

async function findPeer(username: string): Promise<PeerRow | undefined> {
  return getDb()
    .prepare("SELECT id, username, avatar, pro, role FROM users WHERE username = ? COLLATE NOCASE")
    .get(decodeURIComponent(username)) as PeerRow | undefined;
}

async function authenticatePeer(params: Promise<{ username: string }>) {
  const user = await getCurrentUser();
  if (!user) return { error: privateJson({ error: "Sign in required" }, { status: 401 }) };
  const { username } = await params;
  const peer = await findPeer(username);
  if (!peer || peer.id === user.id) {
    return { error: privateJson({ error: "Unknown user" }, { status: 404 }) };
  }
  return { user, peer };
}

// GET /api/dm/<username>?after=<id> — read-only thread retrieval. Read-state is
// intentionally not mutated here because cross-site top-level GET navigation can
// carry SameSite=Lax cookies; clients explicitly acknowledge visibility through
// the CSRF-protected PUT handler below.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  const auth = await authenticatePeer(params);
  if ("error" in auth) return auth.error;
  const { user, peer } = auth;
  const after = Number(new URL(req.url).searchParams.get("after") ?? "0") || 0;
  const rows = getDb()
    .prepare(
      `SELECT id, sender_id, body, media_url, media_type, created_at FROM dm_messages
       WHERE ((sender_id = :me AND recipient_id = :peer) OR (sender_id = :peer AND recipient_id = :me))
         AND id > :after
       ORDER BY id DESC LIMIT :page`,
    )
    .all({ me: user.id, peer: peer.id, after, page: PAGE }) as {
    id: number;
    sender_id: number;
    body: string;
    media_url: string | null;
    media_type: string | null;
    created_at: string;
  }[];
  const messages = rows.reverse().map((m) => ({
    id: m.id,
    mine: m.sender_id === user.id,
    body: m.body,
    media_url: m.media_url,
    media_type: m.media_type,
    created_at: m.created_at,
  }));
  return privateJson({
    peer: { username: peer.username, avatar: peer.avatar, pro: peer.pro, role: peer.role },
    messages,
  });
}

// PUT /api/dm/<username> — explicit protected acknowledgement that messages in
// this open conversation have been displayed. The mutation is not a safe GET.
export async function PUT(
  _req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  const auth = await authenticatePeer(params);
  if ("error" in auth) return auth.error;
  const { user, peer } = auth;
  const db = getDb();
  const latest = db
    .prepare(
      `SELECT MAX(id) AS id FROM dm_messages
       WHERE (sender_id = :me AND recipient_id = :peer) OR (sender_id = :peer AND recipient_id = :me)`,
    )
    .get({ me: user.id, peer: peer.id }) as { id: number | null };
  if (latest.id) {
    db.prepare(
      `INSERT INTO dm_reads (reader_id, peer_id, last_read_id) VALUES (?, ?, ?)
       ON CONFLICT (reader_id, peer_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
    ).run(user.id, peer.id, latest.id);
  }
  return privateJson({ ok: true, lastReadId: latest.id ?? 0 });
}

// POST /api/dm/<username> { body } — send a private message.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  const auth = await authenticatePeer(params);
  if ("error" in auth) return auth.error;
  const { user, peer } = auth;
  const json = (await readBoundedJson(req).catch(() => null)) as {
    body?: string;
    media_url?: string;
    media_type?: string;
  } | null;
  const body = (json?.body ?? "").trim().slice(0, MAX_BODY);
  const media = json?.media_url == null
    ? null
    : validateOwnedChatMediaReference({ userId: user.id, mediaUrl: json.media_url, mediaType: json.media_type });
  if (json?.media_url != null && !media) {
    return privateJson({ error: "You may only attach media uploaded by your own account with its validated type" }, { status: 403 });
  }
  const mediaUrl = media?.mediaUrl ?? null;
  const mediaType = media?.mediaType ?? null;
  if (!body && !mediaUrl) {
    return privateJson({ error: "Empty message" }, { status: 400 });
  }
  const info = getDb()
    .prepare("INSERT INTO dm_messages (sender_id, recipient_id, body, media_url, media_type) VALUES (?, ?, ?, ?, ?)")
    .run(user.id, peer.id, body, mediaUrl, mediaType);
  return privateJson({ ok: true, id: Number(info.lastInsertRowid) });
}

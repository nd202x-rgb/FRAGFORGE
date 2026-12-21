import "server-only";

const CHAT_MEDIA_RE = /^\/uploads\/chat\/c(\d+)-[a-z0-9-]+\.(png|jpg|webp|gif|mp4|webm|mp3|ogg|wav|pdf)$/i;
const TYPE_BY_EXT: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", pdf: "application/pdf",
};

/**
 * Chat upload names immutably encode the uploader id. Callers must prove that
 * the account attaching media is that uploader; merely knowing another user's
 * random URL is not permission to republish it in a DM/group/public room.
 */
export function validateOwnedChatMediaReference(input: {
  userId: number;
  mediaUrl: unknown;
  mediaType: unknown;
}): { mediaUrl: string; mediaType: string } | null {
  if (typeof input.mediaUrl !== "string") return null;
  const mediaUrl = input.mediaUrl.slice(0, 200);
  const match = CHAT_MEDIA_RE.exec(mediaUrl);
  if (!match || Number(match[1]) !== input.userId) return null;
  const extension = match[2].toLowerCase();
  const expectedType = TYPE_BY_EXT[extension];
  if (input.mediaType !== expectedType) return null;
  return { mediaUrl, mediaType: expectedType };
}

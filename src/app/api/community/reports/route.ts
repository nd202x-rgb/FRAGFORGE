import { z } from "zod";
import { reportCommunityContent } from "@/lib/shop/content";
import { communityApiError, communityJson, requireCommunityApiUser } from "@/lib/shop/community-api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const schema = z.object({
  targetType: z.enum(["post", "comment", "user"]),
  targetId: z.number().int().positive(),
  reason: z.string().min(3).max(240),
  details: z.string().max(4000).optional(),
});

export async function POST(request: Request) {
  const auth = await requireCommunityApiUser();
  if (auth.response) return auth.response;
  try {
    const input = schema.parse(await readBoundedJson(request).catch(() => null));
    const id = reportCommunityContent({ ...input, actor: auth.user });
    return communityJson({ id, received: true }, { status: 201 });
  } catch (error) {
    return communityApiError(error);
  }
}

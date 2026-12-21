import { z } from "zod";
import { createCommunityComment, getPublicCommunityPost } from "@/lib/shop/content";
import {
  communityApiError,
  communityJson,
  communityPathId,
  requireCommunityApiUser,
} from "@/lib/shop/community-api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const schema = z.object({ body: z.string().min(1).max(5000) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCommunityApiUser();
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const postId = communityPathId(id);
    const input = schema.parse(await readBoundedJson(request).catch(() => null));
    const commentId = createCommunityComment({ postId, body: input.body, actor: auth.user });
    return communityJson({ id: commentId, post: getPublicCommunityPost(postId) }, { status: 201 });
  } catch (error) {
    return communityApiError(error);
  }
}

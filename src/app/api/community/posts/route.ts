import { z } from "zod";
import {
  createCommunityPost,
  getPublicCommunityPost,
  listPublicCommunityPosts,
} from "@/lib/shop/content";
import { communityApiError, communityJson, requireCommunityApiUser } from "@/lib/shop/community-api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  title: z.string().min(3).max(240),
  body: z.string().min(1).max(20_000),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "30", 10);
    return communityJson({ posts: listPublicCommunityPosts({ limit: Number.isFinite(limit) ? limit : 30 }) });
  } catch (error) {
    return communityApiError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireCommunityApiUser();
  if (auth.response) return auth.response;
  try {
    const input = createSchema.parse(await readBoundedJson(request).catch(() => null));
    const id = createCommunityPost(input, auth.user);
    return communityJson({ id, post: getPublicCommunityPost(id) }, { status: 201 });
  } catch (error) {
    return communityApiError(error);
  }
}

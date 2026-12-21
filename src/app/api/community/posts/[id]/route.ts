import { getPublicCommunityPost } from "@/lib/shop/content";
import { communityApiError, communityJson, communityPathId } from "@/lib/shop/community-api";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const post = getPublicCommunityPost(communityPathId(id));
    if (!post) throw new Error("Community post not found or not available");
    return communityJson({ post });
  } catch (error) {
    return communityApiError(error);
  }
}

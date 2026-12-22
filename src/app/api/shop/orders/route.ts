import { listPublicOrdersForUser } from "@/lib/shop/orders";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const context = await publicShopContext(request);
    if (!context.user) return Response.json({ error: "Sign in required" }, { status: 401 });
    return publicJson({ orders: listPublicOrdersForUser(context.user.id) });
  } catch (error) {
    return publicApiError(error);
  }
}

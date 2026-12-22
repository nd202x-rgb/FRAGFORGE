import { z } from "zod";
import { getPublicOrderForUser } from "@/lib/shop/orders";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";

export const dynamic = "force-dynamic";

const orderNumberSchema = z.string().regex(/^FF-\d{8}-[A-F0-9]{8}$/i);

export async function GET(request: Request, ctx: RouteContext<"/api/shop/orders/[orderNumber]">) {
  try {
    const context = await publicShopContext(request);
    if (!context.user) return Response.json({ error: "Sign in required" }, { status: 401 });
    const { orderNumber } = await ctx.params;
    const parsedOrderNumber = orderNumberSchema.parse(orderNumber).toUpperCase();
    const order = getPublicOrderForUser(parsedOrderNumber, context.user.id);
    if (!order) return Response.json({ error: "Order not found" }, { status: 404 });
    return publicJson({ order });
  } catch (error) {
    return publicApiError(error);
  }
}

import { z } from "zod";
import { createHostedCheckoutForOrder } from "@/lib/shop/payments/service";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  orderNumber: z.string().min(8).max(80),
  idempotencyKey: z.string().min(8).max(160),
});

export async function POST(request: Request) {
  try {
    const context = await publicShopContext(request);
    if (!context.user) return Response.json({ error: "Sign in required" }, { status: 401, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
    const input = bodySchema.parse(await readBoundedJson(request).catch(() => null));
    const checkout = await createHostedCheckoutForOrder({ input, user: context.user });
    return publicJson({ checkout }, { status: checkout.enabled ? 201 : 503 });
  } catch (error) {
    return publicApiError(error);
  }
}

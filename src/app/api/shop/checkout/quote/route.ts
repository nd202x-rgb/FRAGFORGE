import { z } from "zod";
import { calculateCheckoutQuote } from "@/lib/shop/orders";
import { cartContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const quoteSchema = z.object({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  shippingRateId: z.number().int().positive().optional(),
});

/**
 * Server-side exact checkout review quote. Product prices, destination-specific
 * verified supplier shipping and customer shipping charges are recalculated
 * here rather than trusting browser subtotals. The hash is required by checkout
 * so changed totals cannot be silently accepted.
 */
export async function POST(request: Request) {
  try {
    const context = await cartContext(request);
    if (!context.user) {
      return Response.json({ error: "Sign in required before checkout quote" }, { status: 401, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
    }
    const input = quoteSchema.parse(await readBoundedJson(request).catch(() => null));
    const quote = calculateCheckoutQuote({
      cartId: context.cart.id,
      userId: context.user.id,
      countryCode: input.countryCode,
      shippingRateId: input.shippingRateId,
    });
    return publicJson({ quote });
  } catch (error) {
    return publicApiError(error);
  }
}

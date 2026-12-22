import { z } from "zod";
import { listRecentlyViewedProducts, recordRecentlyViewed } from "@/lib/shop/cart";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { decorateProductsForStorefront } from "@/lib/shop/storefront";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const schema = z.object({ productId: z.number().int().positive() });

function owner(context: Awaited<ReturnType<typeof publicShopContext>>) {
  return { userId: context.user?.id ?? null, anonymousToken: context.anonymousToken };
}

export async function GET(request: Request) {
  try {
    const context = await publicShopContext(request, { createToken: true });
    const products = listRecentlyViewedProducts({ ...owner(context), limit: 12 });
    return publicJson({ products: decorateProductsForStorefront(products, context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = schema.parse(await readBoundedJson(request).catch(() => null));
    const context = await publicShopContext(request, { createToken: true });
    recordRecentlyViewed({ ...owner(context), productId: input.productId });
    const products = listRecentlyViewedProducts({ ...owner(context), limit: 12 });
    return publicJson({ products: decorateProductsForStorefront(products, context.preference) }, { status: 201 });
  } catch (error) {
    return publicApiError(error);
  }
}

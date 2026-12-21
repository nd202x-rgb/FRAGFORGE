import { z } from "zod";
import { listWishlistProducts, removeWishlistItem, saveWishlistItem } from "@/lib/shop/cart";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { decorateProductsForStorefront } from "@/lib/shop/storefront";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const schema = z.object({ productId: z.number().int().positive() });
async function body(request: Request): Promise<unknown> {
  try {
    return await readBoundedJson(request);
  } catch {
    return {};
  }
}

function owner(context: Awaited<ReturnType<typeof publicShopContext>>) {
  return { userId: context.user?.id ?? null, anonymousToken: context.anonymousToken };
}

export async function GET(request: Request) {
  try {
    const context = await publicShopContext(request, { createToken: true });
    const products = listWishlistProducts(owner(context));
    return publicJson({ products: decorateProductsForStorefront(products, context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = schema.parse(await body(request));
    const context = await publicShopContext(request, { createToken: true });
    saveWishlistItem({ ...owner(context), productId: input.productId });
    const products = listWishlistProducts(owner(context));
    return publicJson({ products: decorateProductsForStorefront(products, context.preference) }, { status: 201 });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const input = schema.parse(await body(request));
    const context = await publicShopContext(request, { createToken: true });
    removeWishlistItem({ ...owner(context), productId: input.productId });
    const products = listWishlistProducts(owner(context));
    return publicJson({ products: decorateProductsForStorefront(products, context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

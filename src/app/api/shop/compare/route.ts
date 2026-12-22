import { z } from "zod";
import { listCompareProducts, removeCompareItem, saveCompareItem } from "@/lib/shop/cart";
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
    return publicJson({ products: decorateProductsForStorefront(listCompareProducts(owner(context)), context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = schema.parse(await body(request));
    const context = await publicShopContext(request, { createToken: true });
    const existing = listCompareProducts(owner(context));
    if (existing.length >= 4 && !existing.some((product) => product.id === input.productId)) {
      throw new Error("Compare up to four products at a time");
    }
    saveCompareItem({ ...owner(context), productId: input.productId });
    return publicJson(
      { products: decorateProductsForStorefront(listCompareProducts(owner(context)), context.preference) },
      { status: 201 },
    );
  } catch (error) {
    return publicApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const input = schema.parse(await body(request));
    const context = await publicShopContext(request, { createToken: true });
    removeCompareItem({ ...owner(context), productId: input.productId });
    return publicJson({ products: decorateProductsForStorefront(listCompareProducts(owner(context)), context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

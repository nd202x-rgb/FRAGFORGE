import { getPublishedProductBySlug, listRelatedProducts } from "@/lib/shop/catalog";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { decorateProductForStorefront, decorateProductsForStorefront } from "@/lib/shop/storefront";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const product = getPublishedProductBySlug(decodeURIComponent(slug));
    if (!product) throw new Error("Product is not publicly available");
    const { preference } = await publicShopContext(request);
    return publicJson({
      product: decorateProductForStorefront(product, preference),
      relatedProducts: decorateProductsForStorefront(listRelatedProducts(product), preference),
    });
  } catch (error) {
    return publicApiError(error);
  }
}

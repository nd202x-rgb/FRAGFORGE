import { listPublicCatalogFacets } from "@/lib/shop/catalog";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { listPublicCategories } from "@/lib/shop/storefront";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return publicJson({ categories: listPublicCategories(), facets: listPublicCatalogFacets() });
  } catch (error) {
    return publicApiError(error);
  }
}

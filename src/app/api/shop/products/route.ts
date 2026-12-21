import { countPublishedProducts, listPublicCatalogFacets, listPublishedProducts } from "@/lib/shop/catalog";
import { publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { decorateProductsForStorefront, listPublicCategories, sortStorefrontProductsByDisplayPrice } from "@/lib/shop/storefront";

export const dynamic = "force-dynamic";

function clean(value: string | null, max = 120): string | undefined {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const sortRaw = url.searchParams.get("sort");
    const availabilityRaw = url.searchParams.get("availability");
    const page = Math.max(Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "24", 10) || 24, 1), 48);
    const query = {
      query: clean(url.searchParams.get("q"), 120),
      categorySlug: clean(url.searchParams.get("category")),
      scale: clean(url.searchParams.get("scale"), 80),
      manufacturer: clean(url.searchParams.get("manufacturer"), 160),
      brand: clean(url.searchParams.get("brand"), 160),
      availability: ["available", "unavailable", "unknown"].includes(availabilityRaw ?? "")
        ? (availabilityRaw as "available" | "unavailable" | "unknown")
        : undefined,
      sort: ["newest", "title", "price_asc", "price_desc"].includes(sortRaw ?? "")
        ? (sortRaw as "newest" | "title" | "price_asc" | "price_desc")
        : "newest" as const,
      limit,
      offset: (page - 1) * limit,
    };
    const { preference } = await publicShopContext(request);
    const priceSorted = query.sort === "price_asc" || query.sort === "price_desc";
    const effectiveQuery = { ...query, unpaged: priceSorted };
    const total = countPublishedProducts(effectiveQuery);
    const decorated = decorateProductsForStorefront(listPublishedProducts(effectiveQuery), preference);
    const ordered = priceSorted
      ? sortStorefrontProductsByDisplayPrice(decorated, query.sort === "price_asc" ? "asc" : "desc")
      : decorated;
    const products = priceSorted ? ordered.slice((page - 1) * limit, page * limit) : ordered;
    return publicJson({
      products,
      categories: listPublicCategories(),
      facets: listPublicCatalogFacets(),
      pagination: { page, limit, total, pages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (error) {
    return publicApiError(error);
  }
}

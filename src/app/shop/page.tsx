import type { Metadata } from "next";
import { CatalogView, type CatalogFilters } from "@/components/shop/CatalogView";
import { RecentlyViewedClient } from "@/components/shop/RecentlyViewedClient";
import { countPublishedProducts, listPublicCatalogFacets, listPublishedProducts } from "@/lib/shop/catalog";
import { readShopPreferences } from "@/lib/shop/identity";
import { decorateProductsForStorefront, listPublicCategories, sortStorefrontProductsByDisplayPrice } from "@/lib/shop/storefront";

export const metadata: Metadata = { title: "Catalogue" };
export const dynamic = "force-dynamic";

function scalar(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function filtersFromSearch(searchParams: Record<string, string | string[] | undefined>): CatalogFilters {
  const sortRaw = scalar(searchParams.sort);
  const availabilityRaw = scalar(searchParams.availability);
  return {
    q: scalar(searchParams.q).slice(0, 120),
    category: scalar(searchParams.category).slice(0, 120),
    scale: scalar(searchParams.scale).slice(0, 80),
    manufacturer: scalar(searchParams.manufacturer).slice(0, 160),
    brand: scalar(searchParams.brand).slice(0, 160),
    availability: ["available", "unavailable", "unknown"].includes(availabilityRaw) ? availabilityRaw : "",
    sort: ["newest", "title", "price_asc", "price_desc"].includes(sortRaw) ? sortRaw : "newest",
  };
}

function catalogQuery(filters: CatalogFilters, page: number, limit: number) {
  return {
    query: filters.q || undefined,
    categorySlug: filters.category || undefined,
    scale: filters.scale || undefined,
    manufacturer: filters.manufacturer || undefined,
    brand: filters.brand || undefined,
    availability: (filters.availability || undefined) as "available" | "unavailable" | "unknown" | undefined,
    sort: filters.sort as "newest" | "title" | "price_asc" | "price_desc",
    limit,
    offset: (page - 1) * limit,
  };
}

export default async function ShopPage(props: PageProps<"/shop">) {
  const searchParams = await props.searchParams;
  const filters = filtersFromSearch(searchParams);
  const page = Math.max(Number.parseInt(scalar(searchParams.page) || "1", 10) || 1, 1);
  const limit = 24;
  const priceSorted = filters.sort === "price_asc" || filters.sort === "price_desc";
  const query = { ...catalogQuery(filters, page, limit), unpaged: priceSorted };
  const preference = await readShopPreferences();
  const total = countPublishedProducts(query);
  const decorated = decorateProductsForStorefront(listPublishedProducts(query), preference);
  const ordered = priceSorted
    ? sortStorefrontProductsByDisplayPrice(decorated, filters.sort === "price_asc" ? "asc" : "desc")
    : decorated;
  const products = priceSorted ? ordered.slice((page - 1) * limit, page * limit) : ordered;
  const categories = listPublicCategories();
  const facets = listPublicCatalogFacets();

  return (
    <>
      <CatalogView
        products={products}
        categories={categories}
        facets={facets}
        total={total}
        page={page}
        limit={limit}
        filters={filters}
        basePath="/shop"
        title="Collectibles catalogue"
        description="Search and filter administrator-approved collectibles. Customer selling prices are the only prices displayed; internal acquisition economics remain private."
      />
      <div className="mx-auto max-w-7xl px-4 pb-12 sm:px-6">
        <RecentlyViewedClient />
      </div>
    </>
  );
}

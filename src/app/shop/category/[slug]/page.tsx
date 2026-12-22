import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CatalogView, type CatalogFilters } from "@/components/shop/CatalogView";
import { RecentlyViewedClient } from "@/components/shop/RecentlyViewedClient";
import { countPublishedProducts, listPublicCatalogFacets, listPublishedProducts } from "@/lib/shop/catalog";
import { readShopPreferences } from "@/lib/shop/identity";
import { decorateProductsForStorefront, getPublicCategory, listPublicCategories, sortStorefrontProductsByDisplayPrice } from "@/lib/shop/storefront";

export const dynamic = "force-dynamic";

function scalar(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function filtersFromSearch(searchParams: Record<string, string | string[] | undefined>, category: string): CatalogFilters {
  const sortRaw = scalar(searchParams.sort);
  const availabilityRaw = scalar(searchParams.availability);
  return {
    q: scalar(searchParams.q).slice(0, 120),
    category,
    scale: scalar(searchParams.scale).slice(0, 80),
    manufacturer: scalar(searchParams.manufacturer).slice(0, 160),
    brand: scalar(searchParams.brand).slice(0, 160),
    availability: ["available", "unavailable", "unknown"].includes(availabilityRaw) ? availabilityRaw : "",
    sort: ["newest", "title", "price_asc", "price_desc"].includes(sortRaw) ? sortRaw : "newest",
  };
}

export async function generateMetadata(props: PageProps<"/shop/category/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const category = getPublicCategory(slug);
  return category ? { title: category.name, description: category.description } : {};
}

export default async function CategoryPage(props: PageProps<"/shop/category/[slug]">) {
  const { slug } = await props.params;
  const category = getPublicCategory(slug);
  if (!category) notFound();
  const searchParams = await props.searchParams;
  const filters = filtersFromSearch(searchParams, category.slug);
  const page = Math.max(Number.parseInt(scalar(searchParams.page) || "1", 10) || 1, 1);
  const limit = 24;
  const query = {
    query: filters.q || undefined,
    categorySlug: category.slug,
    scale: filters.scale || undefined,
    manufacturer: filters.manufacturer || undefined,
    brand: filters.brand || undefined,
    availability: (filters.availability || undefined) as "available" | "unavailable" | "unknown" | undefined,
    sort: filters.sort as "newest" | "title" | "price_asc" | "price_desc",
    limit,
    offset: (page - 1) * limit,
  };
  const priceSorted = filters.sort === "price_asc" || filters.sort === "price_desc";
  const effectiveQuery = { ...query, unpaged: priceSorted };
  const preference = await readShopPreferences();
  const decorated = decorateProductsForStorefront(listPublishedProducts(effectiveQuery), preference);
  const ordered = priceSorted
    ? sortStorefrontProductsByDisplayPrice(decorated, filters.sort === "price_asc" ? "asc" : "desc")
    : decorated;
  const products = priceSorted ? ordered.slice((page - 1) * limit, page * limit) : ordered;

  return (
    <>
      <CatalogView
        products={products}
        categories={listPublicCategories()}
        facets={listPublicCatalogFacets()}
        total={countPublishedProducts(effectiveQuery)}
        page={page}
        limit={limit}
        filters={filters}
        basePath={`/shop/category/${category.slug}`}
        title={category.name}
        description={category.description || "Administrator-approved collectibles in this category."}
      />
      <div className="mx-auto max-w-7xl px-4 pb-12 sm:px-6">
        <RecentlyViewedClient />
      </div>
    </>
  );
}

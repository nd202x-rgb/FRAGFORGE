import Link from "next/link";
import type { PublicCatalogFacetsDTO, PublicCategoryDTO, StorefrontProductDTO } from "@/lib/shop/types";
import { ProductCard } from "./ProductCard";

export interface CatalogFilters {
  q: string;
  category: string;
  scale: string;
  manufacturer: string;
  brand: string;
  availability: string;
  sort: string;
}

function pageHref(basePath: string, filters: CatalogFilters, page: number): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function CatalogView({
  products,
  categories,
  facets,
  total,
  page,
  limit,
  filters,
  basePath,
  title,
  description,
}: {
  products: StorefrontProductDTO[];
  categories: PublicCategoryDTO[];
  facets: PublicCatalogFacetsDTO;
  total: number;
  page: number;
  limit: number;
  filters: CatalogFilters;
  basePath: string;
  title: string;
  description: string;
}) {
  const pages = Math.max(Math.ceil(total / limit), 1);
  return (
    <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="grid gap-8 lg:grid-cols-[270px_1fr]">
        <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
          <div className="store-card p-5">
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Catalogue</p>
            <h1 className="store-heading-serif mt-2 text-3xl font-black text-zinc-950">{title}</h1>
            <p className="store-muted mt-3 text-sm leading-6">{description}</p>
          </div>
          <div className="store-card p-4">
            <p className="store-label">Categories</p>
            <div className="flex flex-wrap gap-2 lg:flex-col lg:items-stretch">
              <Link href="/shop" className="store-button store-button-secondary justify-between px-3 py-2 text-sm">
                All collectibles <span>{categories.reduce((sum, category) => sum + category.productCount, 0)}</span>
              </Link>
              {categories.map((category) => (
                <Link key={category.slug} href={`/shop/category/${category.slug}`} className="store-button store-button-secondary justify-between px-3 py-2 text-sm">
                  <span>{category.name}</span><span>{category.productCount}</span>
                </Link>
              ))}
            </div>
          </div>
        </aside>

        <section>
          <form className="store-card grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-7" action={basePath} method="get">
            <label className="xl:col-span-2">
              <span className="store-label">Search</span>
              <input className="store-input" name="q" defaultValue={filters.q} placeholder="Search title, brand, manufacturer" />
            </label>
            <label>
              <span className="store-label">Scale</span>
              <select className="store-select" name="scale" defaultValue={filters.scale}>
                <option value="">All scales</option>
                {facets.scales.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>
              <span className="store-label">Manufacturer</span>
              <select className="store-select" name="manufacturer" defaultValue={filters.manufacturer}>
                <option value="">All manufacturers</option>
                {facets.manufacturers.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>
              <span className="store-label">Brand</span>
              <select className="store-select" name="brand" defaultValue={filters.brand}>
                <option value="">All brands</option>
                {facets.brands.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>
              <span className="store-label">Availability</span>
              <select className="store-select" name="availability" defaultValue={filters.availability}>
                <option value="">Any</option>
                <option value="available">Available</option>
                <option value="unavailable">Unavailable</option>
                <option value="unknown">Unknown</option>
              </select>
            </label>
            <label>
              <span className="store-label">Sort</span>
              <select className="store-select" name="sort" defaultValue={filters.sort}>
                <option value="newest">Newest</option>
                <option value="title">Title A–Z</option>
                <option value="price_asc">Price low to high</option>
                <option value="price_desc">Price high to low</option>
              </select>
            </label>
            {filters.category && <input type="hidden" name="category" value={filters.category} />}
            <div className="flex gap-2 md:col-span-2 xl:col-span-7">
              <button type="submit" className="store-button">Apply filters</button>
              <Link href={basePath} className="store-button store-button-secondary">Reset</Link>
              <span className="store-muted ml-auto self-center text-sm">{total} verified {total === 1 ? "product" : "products"}</span>
            </div>
          </form>

          {products.length > 0 ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {products.map((product) => <ProductCard key={product.id} product={product} />)}
            </div>
          ) : (
            <div className="store-card mt-6 p-10 text-center">
              <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">No published inventory yet</p>
              <h2 className="mt-3 text-2xl font-black tracking-tight text-zinc-950">The catalogue is ready for verified products</h2>
              <p className="store-muted mx-auto mt-3 max-w-2xl text-sm leading-6">
                No fake inventory has been seeded. Products appear here only after compliant manual or approved-API import,
                content-rights review, authenticity/IP review, pricing calculation, approval and publication.
              </p>
            </div>
          )}

          {pages > 1 && (
            <nav className="mt-7 flex items-center justify-center gap-2">
              {page > 1 && <Link className="store-button store-button-secondary" href={pageHref(basePath, filters, page - 1)}>Previous</Link>}
              <span className="store-chip">Page {page} of {pages}</span>
              {page < pages && <Link className="store-button store-button-secondary" href={pageHref(basePath, filters, page + 1)}>Next</Link>}
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { ShowroomHero, type ShowroomHeroItem } from "@/components/showroom/ShowroomHero";
import { ProductRail, UniverseGrid, type UniverseTile } from "@/components/showroom/ShowroomRails";
import { listPublishedProducts } from "@/lib/shop/catalog";
import { readShopPreferences } from "@/lib/shop/identity";
import { decorateProductsForStorefront } from "@/lib/shop/storefront";
import type { StorefrontProductDTO } from "@/lib/shop/types";

export const metadata: Metadata = {
  title: "Tessaro Collectibles — cinematic international collectibles showroom",
  description: "A futuristic premium showroom for diecast cars, hypercar miniatures, anime figures and limited-edition collectibles.",
};

export const dynamic = "force-dynamic";

const FALLBACK_ITEMS: ShowroomHeroItem[] = [
  {
    id: "fallback-reventon",
    title: "Lamborghini Reventón 1:18 scale diecast",
    eyebrow: "Hypercar collection",
    brand: "Lamborghini",
    scale: "1:18",
    price: "$249.00",
    image: "/showroom/lamborghini-reventon.webp",
    href: "/shop/category/miniature-cars",
    availability: "Showcase preview",
    description: "A cinematic centerpiece for the hypercar vault: sharp angles, dark metallic presence and exhibition-grade scale-model drama.",
  },
  {
    id: "fallback-aventador",
    title: "Bburago Lamborghini Aventador 1:18",
    eyebrow: "Diecast universe",
    brand: "Bburago · Lamborghini",
    scale: "1:18",
    price: "$49.99",
    image: "/showroom/lamborghini-aventador-bburago.jpg",
    href: "/shop/category/diecast-model-cars",
    availability: "Showcase preview",
    description: "Bright supercar energy for a collectors' shelf, presented with premium showroom lighting instead of ordinary marketplace tiles.",
  },
  {
    id: "fallback-miku",
    title: "Hatsune Miku Greatest Idol figure",
    eyebrow: "Anime universe",
    brand: "Good Smile Company · Vocaloid",
    scale: "1/8 scale",
    price: "$189.99",
    image: "/showroom/hatsune-miku-greatest-idol.jpg",
    href: "/shop/category/anime-figures",
    availability: "Showcase preview",
    description: "Anime centerpiece energy with luminous color, character presence and the kind of presentation serious figure collectors expect.",
  },
  {
    id: "fallback-f12",
    title: "Hot Wheels Ferrari F12 Berlinetta",
    eyebrow: "Limited editions",
    brand: "Hot Wheels · Ferrari",
    scale: "1:64",
    price: "$14.99",
    image: "/showroom/ferrari-f12-hotwheels.webp",
    href: "/shop/category/hot-wheels",
    availability: "Showcase preview",
    description: "Compact Italian exotica in the 1:64 collecting format — small scale, high presence, instantly recognizable.",
  },
];

function heroItem(product: StorefrontProductDTO, index: number): ShowroomHeroItem {
  const image = product.images.find((entry) => entry.isPrimary) ?? product.images[0];
  return {
    id: String(product.id),
    title: product.title,
    eyebrow: product.category?.name ?? ["Diecast universe", "Hypercar collection", "Anime universe", "Limited editions"][index % 4],
    brand: [product.manufacturer, product.brand].filter(Boolean).join(" · ") || "Verified collectible",
    scale: product.scale ?? "Collector scale",
    price: product.displayPrice?.formatted ?? "Price pending",
    image: image?.url ?? FALLBACK_ITEMS[index % FALLBACK_ITEMS.length].image,
    href: `/shop/product/${product.slug}`,
    availability: product.availability === "available" ? "Available now" : product.availability === "unavailable" ? "Unavailable" : "Availability verification pending",
    description: product.description || "An administrator-verified collectible presented inside the Tessaro cinematic showroom.",
  };
}

function productMatches(product: StorefrontProductDTO, patterns: RegExp[]): boolean {
  const haystack = [product.title, product.category?.slug, product.category?.name, product.brand, product.manufacturer].filter(Boolean).join(" ").toLowerCase();
  return patterns.some((pattern) => pattern.test(haystack));
}

export default async function Home() {
  const preference = await readShopPreferences();
  const published = decorateProductsForStorefront(
    listPublishedProducts({ sort: "newest", limit: 24 }),
    preference,
  );
  const heroPriority = [...published].sort((a, b) => {
    const score = (product: StorefrontProductDTO) => {
      if (productMatches(product, [/f12/])) return 0;
      if (productMatches(product, [/250 gto/])) return 1;
      if (productMatches(product, [/revent/])) return 2;
      if (productMatches(product, [/lamborghini/, /ferrari/, /porsche/, /bugatti/])) return 3;
      if (product.category?.slug === "anime-figures") return 5;
      return 4;
    };
    return score(a) - score(b);
  });
  const cutoutShowcase = heroPriority.filter((product) => {
    const image = product.images.find((entry) => entry.isPrimary) ?? product.images[0];
    return image?.url.toLowerCase().endsWith(".webp");
  });
  const showcaseSource = cutoutShowcase.length > 0 ? cutoutShowcase : heroPriority;
  const heroItems = showcaseSource.length > 0
    ? showcaseSource.slice(0, 4).map(heroItem)
    : FALLBACK_ITEMS;

  const automotive = published.filter((product) => productMatches(product, [/diecast/, /miniature/, /hot-wheels/, /lamborghini/, /ferrari/, /porsche/, /bugatti/, /nissan/, /toyota/, /dodge/, /nascar/]));
  const anime = published.filter((product) => productMatches(product, [/anime/, /figure/, /hatsune/, /miku/, /vocaloid/, /dragon-ball/, /one-piece/]));
  const limited = published.filter((product) =>
    product.variants.some((variant) => variant.stockStatus === "limited") ||
    productMatches(product, [/limited edition/, /limited run/, /limited production/]),
  );
  const newArrivals = published.slice(0, 4);

  const tiles: UniverseTile[] = [
    {
      title: "The Diecast Universe",
      kicker: "Miniatures · JDM · scale icons",
      copy: "Precision diecast cars and compact collectibles staged like exhibits in a black-glass vault.",
      href: "/shop/category/diecast-model-cars",
      image: "/showroom/dodge-chargers-diecast.jpg",
      tone: "orange",
    },
    {
      title: "The Hypercar Collection",
      kicker: "Lamborghini · Ferrari · Porsche · Bugatti",
      copy: "Low light, metallic silver, orange accents and centerpiece supercar silhouettes.",
      href: "/shop/category/miniature-cars",
      image: "/showroom/lamborghini-reventon.webp",
      tone: "silver",
    },
    {
      title: "The Anime Universe",
      kicker: "Scale figures · prize figures · statues",
      copy: "Character pieces presented with luminous color and gallery-style reverence.",
      href: "/shop/category/anime-figures",
      image: "/showroom/hatsune-miku-family-mart.jpg",
      tone: "cyan",
    },
    {
      title: "Limited Editions",
      kicker: "Rare · exclusive · numbered",
      copy: "High-contrast presentations for pieces that deserve a slower, more ceremonial reveal.",
      href: "/shop?sort=newest",
      image: "/showroom/ferrari-250gto-hotwheels.webp",
      tone: "red",
    },
  ];

  return (
    <div className="bg-[#020203] text-white">
      <ShowroomHero items={heroItems} />
      <UniverseGrid tiles={tiles} />
      <ProductRail
        eyebrow="Garage lights"
        title="The Diecast Universe"
        copy="Miniature supercars, JDM machines and scale icons from the live catalogue."
        products={automotive.slice(0, 4)}
        href="/shop/category/diecast-model-cars"
      />
      <ProductRail
        eyebrow="Character gallery"
        title="The Anime Universe"
        copy="Anime figures and character pieces presented with the atmosphere of a collector exhibition."
        products={anime.slice(0, 4)}
        href="/shop/category/anime-figures"
      />
      <ProductRail
        eyebrow="Rare vault"
        title="Limited editions"
        copy="Low-production, hard-to-find or otherwise special pieces selected from the live published catalogue."
        products={limited.slice(0, 4)}
        href="/shop?sort=newest"
      />
      <ProductRail
        eyebrow="Freshly unlocked"
        title="New arrivals"
        copy="The newest administrator-published products appear here automatically as soon as they go live."
        products={newArrivals}
        href="/shop?sort=newest"
      />

      <section className="relative overflow-hidden border-t border-white/10 px-4 py-20 sm:px-6">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(255,110,24,0.13),transparent_32%)]" />
        <div className="relative mx-auto grid max-w-7xl gap-8 lg:grid-cols-[1fr_0.8fr] lg:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.32em] text-orange-400">Built for real operation</p>
            <h2 className="mt-3 text-4xl font-black tracking-[-0.04em] text-white sm:text-5xl">A luxury storefront with a practical control room.</h2>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-zinc-400 sm:text-base">
              Customers get cinematic browsing, search, filters, cart, wishlist, checkout and order tracking. The owner gets a protected admin dashboard for product publishing, supplier URLs, private costs, margins, fulfilment status and analytics — all connected to the same database.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/admin" className="rounded-full bg-white px-6 py-3 text-sm font-black uppercase tracking-[0.12em] text-black transition hover:bg-zinc-200">Open admin dashboard</Link>
              <Link href="/shop" className="rounded-full border border-white/16 px-6 py-3 text-sm font-black uppercase tracking-[0.12em] text-white transition hover:border-orange-400/70 hover:text-orange-200">Browse catalogue</Link>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              ["01", "Add product", "Upload imagery, enter verified supplier economics, save draft and publish."],
              ["02", "Private profit", "Supplier cost, margin and supplier URL remain visible only inside admin."],
              ["03", "Dropshipping workflow", "Order appears in admin, then the owner fulfils through the supplier manually."],
              ["04", "International + Sri Lanka", "Destination-aware delivery messaging and LKR/USD customer display."],
            ].map(([number, title, copy]) => (
              <div key={number} className="rounded-3xl border border-white/10 bg-white/[0.035] p-5 backdrop-blur">
                <p className="text-xs font-black tracking-[0.28em] text-orange-400">{number}</p>
                <h3 className="mt-3 font-black text-white">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">{copy}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

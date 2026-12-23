import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-t border-white/10 bg-black">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div className="md:col-span-2">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-400/50 bg-gradient-to-br from-zinc-950 to-zinc-800 text-2xl font-black text-orange-400">
              T
            </span>
            <div>
              <p className="text-xl font-black tracking-[-0.04em] text-white">Tessaro Collectibles</p>
              <p className="text-xs uppercase tracking-[0.26em] text-zinc-500">International collector showroom</p>
            </div>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-zinc-400">
            A cinematic marketplace for diecast cars, hypercar miniatures, anime figures and limited-edition collectibles — operated through a real admin-connected catalogue.
          </p>
        </div>
        <div>
          <h4 className="text-sm font-bold uppercase tracking-wider text-white">Shop</h4>
          <ul className="mt-3 space-y-2 text-sm text-zinc-400">
            <li><Link href="/shop/category/diecast-model-cars" className="hover:text-orange-300">Diecast model cars</Link></li>
            <li><Link href="/shop/category/miniature-cars" className="hover:text-orange-300">Miniature cars</Link></li>
            <li><Link href="/shop/category/hot-wheels" className="hover:text-orange-300">Hot Wheels</Link></li>
            <li><Link href="/shop/category/anime-figures" className="hover:text-orange-300">Anime figures</Link></li>
            <li><Link href="/shop" className="font-semibold text-orange-400">All collectibles →</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-bold uppercase tracking-wider text-white">Account &amp; owner</h4>
          <ul className="mt-3 space-y-2 text-sm text-zinc-400">
            <li><Link href="/cart" className="hover:text-orange-300">Cart</Link></li>
            <li><Link href="/wishlist" className="hover:text-orange-300">Wishlist</Link></li>
            <li><Link href="/orders" className="hover:text-orange-300">Order tracking</Link></li>
            <li><Link href="/compare" className="hover:text-orange-300">Compare collectibles</Link></li>
            <li><Link href="/encyclopedia" className="hover:text-orange-300">Collector encyclopedias</Link></li>
            <li><Link href="/admin" className="hover:text-orange-300">Admin dashboard</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10 py-5 text-center text-xs text-zinc-500">
        Tessaro Collectibles is an independent storefront demonstration. Brand, vehicle, anime and character names remain the property of their respective owners.
        Verify licensing, authenticity, destination support and import duties before buying. Demo imagery is used only to demonstrate the showroom experience.
      </div>
    </footer>
  );
}

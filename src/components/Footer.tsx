import Image from "next/image";
import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-t border-white/10 bg-black">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div className="md:col-span-2">
          <div>
            <Image
              src="/branding/tessaro-logo-white.png"
              alt="Tessaro Collectibles"
              width={944}
              height={461}
              className="h-20 w-auto"
            />
            <p className="mt-2 text-xs uppercase tracking-[0.26em] text-zinc-500">International collector showroom</p>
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

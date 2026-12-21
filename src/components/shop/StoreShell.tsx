import Link from "next/link";
import type { ReactNode } from "react";
import { readShopPreferences } from "@/lib/shop/identity";
import { publicLocalization } from "@/lib/shop/storefront";
import { StorefrontControls } from "./StorefrontControls";

const STORE_LINKS = [
  { href: "/shop", label: "Catalogue" },
  { href: "/cart", label: "Cart" },
  { href: "/wishlist", label: "Wishlist" },
  { href: "/compare", label: "Compare" },
  { href: "/encyclopedia", label: "Encyclopedia" },
  { href: "/community", label: "Community" },
];

export async function StoreShell({ children }: { children: ReactNode }) {
  const preference = await readShopPreferences();
  const localization = publicLocalization(preference);
  return (
    <div className="store-shell">
      <section className="border-b border-zinc-950/10 bg-white/78 backdrop-blur-xl">
        <div className="mx-auto grid max-w-7xl gap-4 px-4 py-5 sm:px-6 lg:grid-cols-[1fr_520px] lg:items-end">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.28em] text-zinc-500">FragForge Collectibles</p>
            <h2 className="store-heading-serif mt-1 text-3xl font-black text-zinc-950 sm:text-4xl">International collector storefront</h2>
            <p className="store-muted mt-2 max-w-3xl text-sm leading-6">
              Premium verified collectibles with transparent customer pricing. Supplier economics are never displayed publicly;
              delivery and import-duty information appears only where configured or verified.
            </p>
            <nav className="mt-4 flex flex-wrap gap-2">
              {STORE_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="store-button store-button-secondary px-4 py-2 text-sm">
                  {link.label}
                </Link>
              ))}
            </nav>
          </div>
          <StorefrontControls localization={localization} />
        </div>
      </section>
      {children}
    </div>
  );
}

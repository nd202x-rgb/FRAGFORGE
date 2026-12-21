import type { Metadata } from "next";
import { StoreShell } from "@/components/shop/StoreShell";
import { WishlistClient } from "@/components/shop/WishlistClient";
import { readShopPreferences } from "@/lib/shop/identity";

export const metadata: Metadata = { title: "Wishlist · FragForge Collectibles" };
export const dynamic = "force-dynamic";

export default async function WishlistPage() {
  const preference = await readShopPreferences();
  return (
    <StoreShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-7">
          <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Collector shortlist</p>
          <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">Wishlist</h1>
        </div>
        <WishlistClient displayCurrency={preference.currency} countryCode={preference.countryCode} />
      </main>
    </StoreShell>
  );
}

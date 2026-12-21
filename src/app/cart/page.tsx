import type { Metadata } from "next";
import { CartClient } from "@/components/shop/CartClient";
import { StoreShell } from "@/components/shop/StoreShell";
import { readShopPreferences } from "@/lib/shop/identity";
import { checkoutPubliclyEnabled } from "@/lib/shop/payments";

export const metadata: Metadata = { title: "Cart · FragForge Collectibles" };
export const dynamic = "force-dynamic";

export default async function CartPage() {
  const preference = await readShopPreferences();
  return (
    <StoreShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-7">
          <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Secure server cart</p>
          <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">Shopping cart</h1>
        </div>
        <CartClient displayCurrency={preference.currency} countryCode={preference.countryCode} checkoutEnabled={checkoutPubliclyEnabled()} />
      </main>
    </StoreShell>
  );
}

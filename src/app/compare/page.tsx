import type { Metadata } from "next";
import Link from "next/link";
import { CompareClient } from "@/components/shop/CompareClient";
import { StoreShell } from "@/components/shop/StoreShell";
import { readShopPreferences } from "@/lib/shop/identity";

export const metadata: Metadata = { title: "Compare collectibles · FragForge Collectibles" };
export const dynamic = "force-dynamic";

export default async function ComparePage() {
  const preference = await readShopPreferences();
  return (
    <StoreShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-7 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Public product comparison</p>
            <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">Compare collectibles</h1>
            <p className="store-muted mt-2 max-w-2xl text-sm">Compare customer-safe product facts, specifications, delivery evidence and selling prices only.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/encyclopedia" className="store-button store-button-secondary px-4 py-2 text-sm">Research guides</Link>
            <Link href="/community" className="store-button store-button-secondary px-4 py-2 text-sm">Ask the community</Link>
          </div>
        </div>
        <CompareClient displayCurrency={preference.currency} countryCode={preference.countryCode} />
      </main>
    </StoreShell>
  );
}

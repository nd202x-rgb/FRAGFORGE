import type { Metadata } from "next";
import Link from "next/link";
import { CheckoutClient } from "@/components/shop/CheckoutClient";
import { StoreShell } from "@/components/shop/StoreShell";
import { getCurrentUser } from "@/lib/auth";
import { checkoutPubliclyEnabled } from "@/lib/shop/payments";

export const metadata: Metadata = { title: "Checkout · FragForge Collectibles" };
export const dynamic = "force-dynamic";

export default async function CheckoutPage() {
  const user = await getCurrentUser();
  return (
    <StoreShell>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="mb-7">
          <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">Secure server-side checkout</p>
          <h1 className="store-heading-serif mt-2 text-4xl font-black text-zinc-950">Checkout</h1>
          <p className="store-muted mt-3 max-w-3xl text-sm leading-6">
            {checkoutPubliclyEnabled()
              ? "Secure hosted checkout is enabled. Order totals are recalculated server-side and payment is verified only through signed provider webhooks."
              : "The checkout architecture is present for review, but real customer order creation is disabled until a payment provider approves this exact business and the hosted-payment/webhook integration passes tests."}
          </p>
        </div>
        {user ? (
          <CheckoutClient accountEmail={user.email} accountName={user.username} checkoutEnabled={checkoutPubliclyEnabled()} />
        ) : (
          <div className="store-card mx-auto max-w-xl p-8 text-center">
            <h2 className="text-3xl font-black text-zinc-950">Sign in required</h2>
            <p className="store-muted mt-3 text-sm leading-6">
              Final checkout requires a FragForge account so your server cart, order history, tracking updates and encrypted delivery details belong to the correct customer.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/login?next=/checkout" className="store-button">Sign in</Link>
              <Link href="/register?next=/checkout" className="store-button store-button-secondary">Create account</Link>
            </div>
          </div>
        )}
      </main>
    </StoreShell>
  );
}

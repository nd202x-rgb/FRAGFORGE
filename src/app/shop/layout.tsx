import type { Metadata } from "next";
import { StoreShell } from "@/components/shop/StoreShell";

export const metadata: Metadata = {
  title: {
    default: "Collectibles shop",
    template: "%s · FragForge Collectibles",
  },
  description: "Premium international collectibles storefront with verified catalogue, customer-only pricing and transparent destination messaging.",
};

export const dynamic = "force-dynamic";

export default function ShopLayout({ children }: LayoutProps<"/shop">) {
  return <StoreShell>{children}</StoreShell>;
}

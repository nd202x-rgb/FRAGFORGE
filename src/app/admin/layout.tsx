import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AuthError, requireAdmin } from "@/lib/auth";

export const metadata: Metadata = {
  title: {
    default: "Commerce admin",
    template: "%s · FragForge admin",
  },
};

const ADMIN_LINKS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/products", label: "Products" },
  { href: "/admin/products/import", label: "Import" },
  { href: "/admin/products/approval", label: "Approval" },
  { href: "/admin/pricing", label: "Pricing" },
  { href: "/admin/suppliers", label: "Suppliers" },
  { href: "/admin/emails", label: "Emails" },
  { href: "/admin/content", label: "Content" },
  { href: "/admin/moderation", label: "Moderation" },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  let username: string;
  try {
    username = (await requireAdmin()).username;
  } catch (error) {
    const unauthenticated = error instanceof AuthError && error.status === 401;
    return (
      <div className="admin-shell px-4 py-16 sm:px-6">
        <div className="admin-card mx-auto max-w-xl p-8 text-center">
          <p className="admin-chip mx-auto">Restricted commerce operations</p>
          <h1 className="mt-4 text-3xl font-black tracking-tight">
            {unauthenticated ? "Sign in required" : "Administrator access required"}
          </h1>
          <p className="admin-muted mt-3 text-sm leading-6">
            {unauthenticated
              ? "Use an authorized administrator account to access supplier import, approval and private cost tools."
              : "Your account is signed in but is not authorized for commerce administration. Authorization is enforced server-side, not by hiding links."}
          </p>
          {unauthenticated ? (
            <Link href="/login?next=/admin" className="admin-button mt-6">
              Sign in
            </Link>
          ) : (
            <Link href="/" className="admin-button admin-button-secondary mt-6">
              Return to FragForge
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <div className="border-b border-zinc-900/10 bg-white/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">FragForge Commerce</p>
            <h1 className="mt-1 text-2xl font-black tracking-tight text-zinc-950">Administration</h1>
            <p className="admin-muted mt-1 text-sm">Signed in as {username}. Supplier economics are private and admin-only.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            {ADMIN_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="admin-button admin-button-secondary">
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      {children}
    </div>
  );
}

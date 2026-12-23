import Link from "next/link";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { UserMenu } from "./UserMenu";
import { NavMenus } from "./NavMenus";

export async function Nav() {
  const user = await getCurrentUser();
  return (
    <header className="sticky top-0 z-50 border-b border-white/10 bg-black/72 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-orange-400/50 bg-gradient-to-br from-zinc-950 to-zinc-800 text-lg font-black text-orange-400 shadow-[0_0_24px_rgba(255,110,24,0.2)] transition-transform group-hover:rotate-6">
            T
          </span>
          <span className="text-lg font-extrabold tracking-[-0.04em] text-white">
            Tessaro <span className="text-orange-400">Collectibles</span>
          </span>
        </Link>
        <NavMenus mode="desktop" />
        <div className="flex items-center gap-2">
          {user && (
            <Link href="/cart" aria-label="Cart" className="hidden h-9 items-center rounded-lg border border-white/10 bg-white/[0.045] px-3 text-xs font-bold text-zinc-300 transition hover:border-orange-400/50 hover:text-white sm:flex lg:hidden xl:flex">
              Cart
            </Link>
          )}
          <NavMenus mode="mobile" />
          {user ? (
            <UserMenu username={user.username} avatar={user.avatar} role={user.role} pro={user.pro} admin={isAdminUser(user)} />
          ) : (
            <>
              <Link
                href="/login"
                className="hidden rounded-lg px-3 py-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white sm:block"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-full bg-orange-500 px-3 py-2 text-xs font-black text-black transition-all hover:bg-orange-400 hover:shadow-[0_0_22px_rgba(255,110,24,0.38)] sm:px-4 sm:text-sm"
              >
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

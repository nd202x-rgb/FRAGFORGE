import Link from "next/link";
import Image from "next/image";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { UserMenu } from "./UserMenu";
import { NavMenus } from "./NavMenus";

export async function Nav() {
  const user = await getCurrentUser();
  return (
    <header className="sticky top-0 z-50 border-b border-edge bg-void/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5">
          <span className="relative block h-9 w-9 overflow-hidden rounded-lg transition-transform group-hover:rotate-12">
            <Image src="/logo-mark.png" alt="FragForge" fill sizes="36px" className="object-cover" />
          </span>
          <span className="text-lg font-extrabold tracking-tight">
            Frag<span className="text-neon">Forge</span>
          </span>
        </Link>
        <NavMenus mode="desktop" />
        <div className="flex items-center gap-2">
          {user && (
            <Link href="/cart" aria-label="Cart" className="hidden h-9 items-center rounded-lg border border-edge bg-panel-2 px-3 text-xs font-bold text-mist transition hover:border-edge-bright hover:text-white sm:flex lg:hidden xl:flex">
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
                className="hidden rounded-lg px-3 py-2 text-sm font-medium text-mist transition-colors hover:text-white sm:block"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-neon px-3 py-2 text-xs font-bold text-void transition-all hover:shadow-[0_0_20px_rgba(255,122,26,0.45)] sm:px-4 sm:text-sm"
              >
                Join free
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

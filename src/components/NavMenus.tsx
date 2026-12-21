"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const SHOP_LINKS = [
  { href: "/shop", label: "Catalogue" },
  { href: "/cart", label: "Cart" },
  { href: "/orders", label: "Orders" },
  { href: "/wishlist", label: "Wishlist" },
  { href: "/compare", label: "Compare" },
];

const KNOWLEDGE_LINKS = [
  { href: "/encyclopedia", label: "All encyclopedias" },
  { href: "/encyclopedia/automotive", label: "Automotive" },
  { href: "/encyclopedia/anime", label: "Anime" },
  { href: "/encyclopedia/fictional-universe", label: "Fictional universes" },
];

const COMMUNITY_LINKS = [
  { href: "/community", label: "Collector community" },
  { href: "/squads", label: "Squad rooms" },
  { href: "/groups", label: "Friend groups" },
  { href: "/messages", label: "Messages" },
  { href: "/connect", label: "Connect accounts" },
];

const GAMING_LINKS = [
  { href: "/games", label: "Game guides" },
  { href: "/media", label: "Media" },
  { href: "/browse", label: "Browse" },
  { href: "/gear", label: "Gear" },
  { href: "/emulators", label: "Emulators" },
  { href: "/gopro", label: "GO PRO" },
];

type NavLink = { href: string; label: string };

function MenuLinks({ links, onNavigate }: { links: NavLink[]; onNavigate: () => void }) {
  return (
    <>
      {links.map((link) => (
        <Link key={link.href} href={link.href} onClick={onNavigate} className="block px-4 py-2.5 text-sm text-mist hover:bg-white/5 hover:text-white">
          {link.label}
        </Link>
      ))}
    </>
  );
}

function NavDropdown({ label, links, open, onOpen, onClose }: {
  label: string;
  links: NavLink[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <div className="relative" data-nav-menu>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => (open ? onClose() : onOpen())}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        className="rounded-lg px-2.5 py-2 text-xs font-medium text-mist transition-colors hover:bg-white/5 hover:text-white xl:px-3 xl:text-sm"
      >
        {label} <span className="text-[9px] text-faint">▾</span>
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-xl border border-edge bg-panel-2 shadow-2xl">
          <MenuLinks links={links} onNavigate={onClose} />
        </div>
      )}
    </div>
  );
}

function MobileSection({ title, links, onNavigate }: { title: string; links: NavLink[]; onNavigate: () => void }) {
  return (
    <div className="border-b border-edge last:border-b-0">
      <p className="px-4 pb-1 pt-3 text-[10px] font-black uppercase tracking-[0.18em] text-faint">{title}</p>
      <MenuLinks links={links} onNavigate={onNavigate} />
    </div>
  );
}

export function NavMenus({ mode = "both" }: { mode?: "desktop" | "mobile" | "both" }) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Close after the navigation commit without a synchronous cascading render.
    const closeTimer = window.setTimeout(() => setOpenMenu(null), 0);
    return () => window.clearTimeout(closeTimer);
  }, [pathname]);

  useEffect(() => {
    const closeForOutsideEvent = (event: MouseEvent | FocusEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpenMenu(null);
    };
    const closeForEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", closeForOutsideEvent);
    document.addEventListener("focusin", closeForOutsideEvent);
    document.addEventListener("keydown", closeForEscape);
    return () => {
      document.removeEventListener("mousedown", closeForOutsideEvent);
      document.removeEventListener("focusin", closeForOutsideEvent);
      document.removeEventListener("keydown", closeForEscape);
    };
  }, []);

  const close = () => setOpenMenu(null);
  const desktop = (key: string, label: string, links: NavLink[]) => (
    <NavDropdown
      key={key}
      label={label}
      links={links}
      open={openMenu === key}
      onOpen={() => setOpenMenu(key)}
      onClose={close}
    />
  );

  return (
    <div ref={rootRef} className="contents">
      {(mode === "both" || mode === "desktop") && (
      <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Primary navigation">
        {desktop("shop", "Shop", SHOP_LINKS)}
        {desktop("encyclopedia", "Encyclopedia", KNOWLEDGE_LINKS)}
        {desktop("community", "Community", COMMUNITY_LINKS)}
        {desktop("gaming", "Gaming", GAMING_LINKS)}
      </nav>
      )}
      {(mode === "both" || mode === "mobile") && (
      <div className="relative lg:hidden" data-nav-menu>
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={openMenu === "mobile"}
          aria-haspopup="menu"
          onClick={() => setOpenMenu(openMenu === "mobile" ? null : "mobile")}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-panel-2 text-mist"
        >
          <span className="text-lg leading-none">☰</span>
        </button>
        {openMenu === "mobile" && (
          <div role="menu" className="absolute right-0 z-50 mt-2 max-h-[72vh] w-64 overflow-y-auto rounded-xl border border-edge bg-panel-2 shadow-2xl">
            <MobileSection title="Collectibles" links={SHOP_LINKS} onNavigate={close} />
            <MobileSection title="Encyclopedia" links={KNOWLEDGE_LINKS} onNavigate={close} />
            <MobileSection title="Community" links={COMMUNITY_LINKS} onNavigate={close} />
            <MobileSection title="Gaming academy" links={GAMING_LINKS} onNavigate={close} />
          </div>
        )}
      </div>
      )}
    </div>
  );
}

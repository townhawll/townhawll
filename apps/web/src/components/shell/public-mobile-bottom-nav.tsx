"use client";

import { Avatar, Button, cn, Separator } from "@townhawll/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { logoutAction } from "@/app/(authenticated)/_actions/logout";
import { TownHawllLogo } from "@/components/brand/townhawll-logo";
import {
  getAccountMenuLinks,
  getVisibleDiscoveryDestinations,
  getVisibleMobileBottomNavigation,
  getVisiblePrimaryNavigation,
  isDiscoveryPathActive,
  isNavItemActive,
  PUBLIC_NAV_ACTIONS,
  type PublicNavUser,
} from "@/lib/public-navigation";
import { DiscoveryTileGrid } from "./public-discovery-menu";
import {
  Bookmark,
  Compass,
  Folder,
  Film,
  Gamepad2,
  Home,
  LogIn,
  LogOut,
  Menu,
  Settings,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";

const MOBILE_NAV_ICONS = {
  browse: Compass,
  games: Gamepad2,
  home: Home,
  screen: Film,
} as const;

export function PublicMobileBottomNav({
  user,
}: Readonly<{
  user: PublicNavUser | null;
}>) {
  const pathname = usePathname();
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const isMoreOpen = openPathname === pathname;
  const dialogRef = useRef<HTMLDialogElement>(null);

  const bottomItems = getVisibleMobileBottomNavigation();
  const discoveryItems = getVisibleDiscoveryDestinations(Boolean(user));
  const accountLinks = user ? getAccountMenuLinks(user) : [];
  const collectionsMenu = getVisiblePrimaryNavigation(false).find(
    (item) => item.id === "collections",
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isMoreOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isMoreOpen && dialog.open) {
      dialog.close();
    }
  }, [isMoreOpen]);

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border-default bg-surface-1/95 pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div
          className="mx-auto grid h-16 max-w-lg"
          style={{
            gridTemplateColumns: `repeat(${bottomItems.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {bottomItems.map((item) => {
            const active =
              item.id === "browse"
                ? isDiscoveryPathActive(pathname, discoveryItems)
                : isNavItemActive(pathname, item.href, item.exact);
            const Icon =
              MOBILE_NAV_ICONS[item.id as keyof typeof MOBILE_NAV_ICONS] ??
              Home;

            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex min-h-12 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors duration-fast",
                  active
                    ? "text-foreground"
                    : "text-foreground-muted hover:text-foreground-secondary",
                )}
                href={item.href}
                key={item.id}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-0.5 w-8 rounded-full bg-accent"
                  />
                ) : null}
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}

          <button
            aria-controls="mobile-more-sheet"
            aria-expanded={isMoreOpen}
            aria-haspopup="dialog"
            className={cn(
              "relative flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors duration-fast",
              isMoreOpen
                ? "text-foreground"
                : "text-foreground-muted hover:text-foreground-secondary",
            )}
            onClick={() => setOpenPathname(pathname)}
            type="button"
          >
            <Menu aria-hidden="true" className="size-5 shrink-0" />
            <span className="truncate">More</span>
          </button>
        </div>
      </nav>

      <dialog
        aria-label="More navigation"
        className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none rounded-t-xl border-0 border-t border-border-default bg-surface-1 p-0 text-foreground shadow-overlay backdrop:bg-black/70 md:hidden"
        id="mobile-more-sheet"
        onCancel={(event) => {
          event.preventDefault();
          setOpenPathname(null);
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            setOpenPathname(null);
          }
        }}
        ref={dialogRef}
      >
        <div className="px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between">
            <TownHawllLogo className="h-5 w-auto" decorative variant="full" />
            <button
              aria-label="Close navigation menu"
              className="inline-flex size-10 cursor-pointer items-center justify-center rounded-md text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
              onClick={() => setOpenPathname(null)}
              type="button"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>

          <Separator className="my-3" />

          {discoveryItems.length > 0 ? (
            <div className="space-y-2">
              <p className="px-1 text-[11px] font-semibold tracking-wider text-foreground-muted uppercase">
                Discover
              </p>
              <DiscoveryTileGrid
                items={discoveryItems}
                onNavigate={() => setOpenPathname(null)}
                pathname={pathname}
              />
              <Separator className="my-3" />
            </div>
          ) : null}

          {collectionsMenu?.kind === "dropdown" && (
            <div className="mb-3 space-y-1">
              {collectionsMenu.children.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={() => setOpenPathname(null)}
                  aria-current={
                    isNavItemActive(pathname, item.href) ? "page" : undefined
                  }
                  className="flex min-h-10 items-center gap-3 rounded-md px-3 text-sm font-medium text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
                >
                  <Folder className="size-4" aria-hidden="true" />
                  {item.id === "collections-discover"
                    ? "Discover Collections"
                    : item.label}
                </Link>
              ))}
              <Separator className="my-2" />
            </div>
          )}
          {user ? (
            <div className="space-y-1">
              <div className="flex items-center gap-3 px-2 py-2">
                <Avatar
                  alt={`${user.displayName} avatar`}
                  className="size-9 shrink-0 rounded-full border border-border-default text-5xl text-foreground-secondary"
                  fallback={user.displayName}
                  src={user.avatarUrl}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {user.displayName}
                  </p>
                  <p className="truncate text-xs text-foreground-muted">
                    {user.username ? `@${user.username}` : user.email}
                  </p>
                </div>
              </div>

              {accountLinks.map((item) => {
                const active = isNavItemActive(pathname, item.href, item.exact);
                const Icon =
                  item.id === "settings"
                    ? Settings
                    : item.id === "library"
                      ? Bookmark
                      : UserRound;

                return (
                  <Link
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors duration-fast",
                      active
                        ? "bg-surface-2 text-foreground"
                        : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                    )}
                    href={item.href}
                    key={item.id}
                    onClick={() => setOpenPathname(null)}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

              <Separator className="my-2" />

              <form action={logoutAction}>
                <input name="callbackUrl" type="hidden" value="/" />
                <Button
                  className="h-11 w-full justify-start gap-3 px-3 font-medium text-foreground-secondary hover:text-foreground"
                  type="submit"
                  variant="ghost"
                >
                  <LogOut aria-hidden="true" className="size-4 shrink-0" />
                  <span>Log Out</span>
                </Button>
              </form>
            </div>
          ) : (
            <div className="space-y-2">
              {PUBLIC_NAV_ACTIONS.signIn.enabled ? (
                <Link
                  className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
                  href={PUBLIC_NAV_ACTIONS.signIn.href}
                  onClick={() => setOpenPathname(null)}
                >
                  <LogIn aria-hidden="true" className="size-4 shrink-0" />
                  <span>{PUBLIC_NAV_ACTIONS.signIn.label}</span>
                </Link>
              ) : null}
              {PUBLIC_NAV_ACTIONS.signUp.enabled ? (
                <Link
                  className="flex min-h-11 items-center gap-3 rounded-md bg-accent px-3 text-sm font-semibold text-accent-foreground transition-colors duration-fast hover:bg-accent-hover"
                  href={PUBLIC_NAV_ACTIONS.signUp.href}
                  onClick={() => setOpenPathname(null)}
                >
                  <UserPlus aria-hidden="true" className="size-4 shrink-0" />
                  <span>{PUBLIC_NAV_ACTIONS.signUp.label}</span>
                </Link>
              ) : null}
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

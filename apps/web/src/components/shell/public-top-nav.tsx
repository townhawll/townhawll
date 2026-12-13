"use client";

import { buttonVariants, cn } from "@townhawll/ui";
import { ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { TownHawllLogo } from "@/components/brand/townhawll-logo";
import { NotificationPopover } from "@/components/notifications/notification-popover";
import {
  GlobalSearchDialog,
  PRODUCTION_SUPPORTED_FILTERS,
  runPublicSearchQuery,
} from "@/components/search";
import { getDefaultSearchFilter } from "@/lib/content-focus";
import {
  getVisiblePrimaryNavigation,
  isNavItemActive,
  PUBLIC_NAV_ACTIONS,
  type PublicNavDropdown,
  type PublicNavUser,
} from "@/lib/public-navigation";
import { PublicAccountMenu } from "./public-account-menu";
import { DiscoveryNavPopover } from "./public-discovery-menu";
import { PUBLIC_CONTAINER_CLASS } from "./public-layout";

function NavDropdown({
  item,
  pathname,
}: Readonly<{
  item: PublicNavDropdown;
  pathname: string;
}>) {
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const isOpen = openPathname === pathname;
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const hasActiveChild = item.children.some((child) =>
    isNavItemActive(pathname, child.href, child.exact),
  );

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpenPathname(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenPathname(null);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-expanded={isOpen}
        aria-haspopup="menu"
        className={cn(
          "inline-flex h-9 cursor-pointer items-center gap-1 rounded-md px-3 text-sm font-medium transition-colors duration-fast",
          hasActiveChild
            ? "bg-surface-2 text-foreground"
            : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
        )}
        onClick={() => setOpenPathname(isOpen ? null : pathname)}
        ref={triggerRef}
        type="button"
      >
        <span>{item.label}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 text-foreground-muted transition-transform duration-fast",
            isOpen && "rotate-180",
          )}
        />
      </button>

      {isOpen ? (
        <div
          aria-label={item.label}
          className="absolute left-0 z-50 mt-2 w-48 rounded-lg border border-border-default bg-surface-2 p-1.5 shadow-overlay"
          role="menu"
        >
          {item.children.map((child) => {
            const active = isNavItemActive(pathname, child.href, child.exact);
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center rounded-md px-2.5 text-sm transition-colors duration-fast",
                  active
                    ? "bg-surface-3 font-medium text-foreground"
                    : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                )}
                href={child.href}
                key={child.id}
                onClick={() => setOpenPathname(null)}
                role="menuitem"
              >
                {child.label}
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function PublicTopNav({
  containerClassName = PUBLIC_CONTAINER_CLASS,
  user,
}: Readonly<{
  containerClassName?: string | undefined;
  user: PublicNavUser | null;
}>) {
  const pathname = usePathname();
  const primaryItems = getVisiblePrimaryNavigation(Boolean(user));
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const isSearchEnabled = PUBLIC_NAV_ACTIONS.search.enabled;

  const handleOpenSearch = useCallback(() => setIsSearchOpen(true), []);
  const handleCloseSearch = useCallback(() => {
    setIsSearchOpen(false);
    requestAnimationFrame(() => searchTriggerRef.current?.focus());
  }, []);

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border-subtle bg-background/95 md:h-16">
      <div
        className={cn(
          "flex h-full items-center justify-between gap-4",
          containerClassName,
        )}
      >
        <div className="flex min-w-0 items-center gap-6">
          <Link
            aria-label="TownHawll home"
            className="inline-flex shrink-0 items-center rounded-sm py-1"
            href="/"
          >
            <TownHawllLogo
              className="hidden h-6 w-auto sm:block md:h-7"
              decorative
              priority
              variant="full"
            />
            <TownHawllLogo
              className="h-7 w-auto sm:hidden"
              decorative
              priority
              variant="mark"
            />
          </Link>

          {primaryItems.length > 0 ? (
            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-1 md:flex"
            >
              {primaryItems.map((item) => {
                if (item.kind === "discovery") {
                  return (
                    <DiscoveryNavPopover
                      items={item.children}
                      key={item.id}
                      label={item.label}
                      pathname={pathname}
                    />
                  );
                }

                if (item.kind === "dropdown") {
                  return (
                    <NavDropdown
                      item={item}
                      key={item.id}
                      pathname={pathname}
                    />
                  );
                }

                const active = isNavItemActive(pathname, item.href, item.exact);
                return (
                  <Link
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-9 items-center rounded-md px-3 text-sm font-medium transition-colors duration-fast",
                      active
                        ? "bg-surface-2 text-foreground"
                        : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                    )}
                    href={item.href}
                    key={item.id}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isSearchEnabled ? (
            <button
              aria-label="Search TownHawll"
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-surface-1 px-2.5 text-sm text-foreground-secondary transition-colors duration-fast hover:border-border-default hover:bg-surface-hover hover:text-foreground"
              onClick={handleOpenSearch}
              ref={searchTriggerRef}
              type="button"
            >
              <Search aria-hidden="true" className="size-4 shrink-0" />
              <span className="hidden text-xs text-foreground-muted lg:inline">
                Search
              </span>
              <kbd className="hidden rounded-sm border border-border-default bg-surface-2 px-1.5 py-0.5 font-sans text-[10px] font-medium text-foreground-muted lg:inline">
                Ctrl K
              </kbd>
            </button>
          ) : null}

          {user ? (
            <>
              <NotificationPopover key={user.email} pathname={pathname} />
              <PublicAccountMenu user={user} />
            </>
          ) : (
            <div className="flex items-center gap-2">
              {PUBLIC_NAV_ACTIONS.signIn.enabled ? (
                <Link
                  className={buttonVariants({ size: "sm", variant: "ghost" })}
                  href={PUBLIC_NAV_ACTIONS.signIn.href}
                >
                  {PUBLIC_NAV_ACTIONS.signIn.label}
                </Link>
              ) : null}
              {PUBLIC_NAV_ACTIONS.signUp.enabled ? (
                <Link
                  className={buttonVariants({ size: "sm", variant: "primary" })}
                  href={PUBLIC_NAV_ACTIONS.signUp.href}
                >
                  {PUBLIC_NAV_ACTIONS.signUp.label}
                </Link>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {isSearchEnabled ? (
        <GlobalSearchDialog
          defaultFilter={getDefaultSearchFilter(user?.contentFocus)}
          isOpen={isSearchOpen}
          onClose={handleCloseSearch}
          onOpen={handleOpenSearch}
          searchQueryFn={runPublicSearchQuery}
          supportedFilters={PRODUCTION_SUPPORTED_FILTERS}
        />
      ) : null}
    </header>
  );
}

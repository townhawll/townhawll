"use client";

import { buttonVariants, cn } from "@townhawll/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { TownHawllLogo } from "@/components/brand/townhawll-logo";
import {
  getVisiblePrimaryNavigation,
  isNavItemActive,
  PUBLIC_NAV_ACTIONS,
  type PublicNavDropdown,
  type PublicNavUser,
} from "@/lib/public-navigation";
import { ChevronDown } from "lucide-react";
import { PublicAccountMenu } from "./public-account-menu";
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
  user,
}: Readonly<{
  user: PublicNavUser | null;
}>) {
  const pathname = usePathname();
  const primaryItems = getVisiblePrimaryNavigation(Boolean(user));

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border-subtle bg-background/95 md:h-16">
      <div
        className={cn(
          "flex h-full items-center justify-between gap-4",
          PUBLIC_CONTAINER_CLASS,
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
          {user ? (
            <PublicAccountMenu user={user} />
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
    </header>
  );
}

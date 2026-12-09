"use client";

import { Avatar, Button, Separator } from "@townhawll/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { logoutAction } from "@/app/(authenticated)/_actions/logout";
import {
  getAccountMenuLinks,
  type PublicNavUser,
} from "@/lib/public-navigation";
import {
  Bookmark,
  ChevronDown,
  LogOut,
  Settings,
  UserRound,
} from "lucide-react";

export function PublicAccountMenu({
  user,
}: Readonly<{
  user: PublicNavUser;
}>) {
  const pathname = usePathname();
  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const isOpen = openPathname === pathname;
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const menuLinks = getAccountMenuLinks(user);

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
        aria-label="Account menu"
        className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-transparent px-1.5 py-1 transition-colors duration-fast hover:border-border-subtle hover:bg-surface-hover"
        onClick={() => setOpenPathname(isOpen ? null : pathname)}
        ref={triggerRef}
        type="button"
      >
        <Avatar
          alt={`${user.displayName} avatar`}
          className="size-8 rounded-full border border-border-default text-4xl text-foreground-secondary"
          fallback={user.displayName}
          src={user.avatarUrl}
        />
        <span className="hidden max-w-36 truncate text-sm font-medium text-foreground sm:block">
          {user.displayName}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="hidden size-4 text-foreground-muted sm:block"
        />
      </button>

      {isOpen ? (
        <div
          aria-label="Account"
          className="absolute right-0 z-50 mt-2 w-64 rounded-lg border border-border-default bg-surface-2 p-2 shadow-overlay"
          role="menu"
        >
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
              {user.username ? (
                <p className="truncate text-xs text-foreground-muted">
                  @{user.username}
                </p>
              ) : (
                <p className="truncate text-xs text-foreground-muted">
                  {user.email}
                </p>
              )}
            </div>
          </div>

          <Separator className="my-1" />

          {menuLinks.map((item) => {
            const Icon =
              item.id === "settings"
                ? Settings
                : item.id === "library"
                  ? Bookmark
                  : UserRound;
            return (
              <Link
                className="flex min-h-9 items-center gap-2.5 rounded-md px-2 text-sm text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
                href={item.href}
                key={item.id}
                onClick={() => setOpenPathname(null)}
                role="menuitem"
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-foreground-muted"
                />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <Separator className="my-1" />

          <form action={logoutAction}>
            <input name="callbackUrl" type="hidden" value="/" />
            <Button
              className="h-9 w-full justify-start gap-2.5 px-2 font-normal text-foreground-secondary hover:text-foreground"
              role="menuitem"
              type="submit"
              variant="ghost"
            >
              <LogOut
                aria-hidden="true"
                className="size-4 shrink-0 text-foreground-muted"
              />
              <span>Log Out</span>
            </Button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

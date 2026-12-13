"use client";

import type { Permission } from "@townhawll/auth/permissions";
import { cn, Separator } from "@townhawll/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { getVisibleAdminNavigationSections } from "@/lib/admin-navigation";

export function AdminNav({
  permissions,
  onNavigate,
  collapsed = false,
}: Readonly<{
  permissions: readonly Permission[];
  onNavigate?: () => void;
  collapsed?: boolean;
}>) {
  const pathname = usePathname();
  const sections = getVisibleAdminNavigationSections(new Set(permissions));

  return (
    <nav
      aria-label="Admin navigation"
      className={cn("flex flex-col", collapsed ? "gap-3" : "gap-5")}
    >
      {sections.map((section, sectionIndex) => {
        const headingId = `admin-nav-section-${section.group
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")}`;

        return (
          <div
            aria-labelledby={collapsed ? undefined : headingId}
            className="flex flex-col"
            key={section.group}
            role="group"
          >
            {collapsed ? (
              sectionIndex > 0 ? (
                <Separator className="mx-auto mb-3 w-7 bg-border-subtle" />
              ) : null
            ) : (
              <p
                className="mb-1.5 px-3 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-foreground-muted"
                id={headingId}
              >
                {section.group}
              </p>
            )}

            <ul className="grid gap-0.5">
              {section.items.map((item) => {
                const active =
                  pathname === item.href ||
                  pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;

                return (
                  <li key={item.href}>
                    <Link
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-9 items-center gap-2.5 rounded-md px-3 text-sm font-medium text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                        active &&
                          "bg-accent-muted text-foreground ring-1 ring-inset ring-accent/20",
                        collapsed && "justify-center px-0",
                      )}
                      href={item.href}
                      title={collapsed ? item.label : undefined}
                      {...(onNavigate ? { onClick: onNavigate } : {})}
                    >
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          "size-4 shrink-0",
                          active && "text-accent",
                        )}
                      />
                      <span className={collapsed ? "sr-only" : "truncate"}>
                        {item.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

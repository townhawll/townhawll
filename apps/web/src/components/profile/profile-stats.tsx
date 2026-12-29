"use client";

import Link from "next/link";
import {
  useProfileTabPending,
  type ProfileTabKey,
} from "./profile-tab-pending";

export type ProfileStatTab = ProfileTabKey;

export interface ProfileStatsProps {
  activeTab: ProfileStatTab;
  baseHref: string;
  counts: {
    rated: number;
    reviews: number;
    tracked: number;
    collections: number;
  };
}

export function ProfileStats({
  activeTab: serverTab,
  baseHref,
  counts,
}: ProfileStatsProps) {
  const ctx = useProfileTabPending();
  const activeTab = ctx ? ctx.activeTab : serverTab;
  const items: readonly {
    key: ProfileStatTab;
    label: string;
    count: number;
    href: string;
  }[] = [
    {
      key: "ratings",
      label: "Ratings",
      count: counts.rated,
      href: baseHref,
    },
    {
      key: "reviews",
      label: "Reviews",
      count: counts.reviews,
      href: `${baseHref}?tab=reviews`,
    },
    {
      key: "library",
      label: "Library",
      count: counts.tracked,
      href: `${baseHref}?tab=library`,
    },
    {
      key: "collections",
      label: "Collections",
      count: counts.collections,
      href: `${baseHref}?tab=collections`,
    },
  ];

  return (
    <ul
      aria-label="Profile statistics"
      className="mt-3 flex flex-wrap gap-x-3 gap-y-2 text-xs sm:mt-4 sm:gap-x-6"
    >
      {items.map(({ key, label, count, href }) => {
        const active = activeTab === key;
        return (
          <li className="min-w-0" key={key}>
            <Link
              aria-current={active ? "page" : undefined}
              className="group -mx-2 -my-1 flex min-h-11 min-w-0 cursor-pointer flex-col justify-center rounded-sm px-2 py-1 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              href={href}
              onClick={(event) => ctx?.navigateTab(event, key, href)}
              scroll={false}
            >
              <span className="text-base leading-tight font-semibold tabular-nums text-foreground sm:text-lg">
                {count.toLocaleString("en")}
              </span>
              <span
                className={
                  active
                    ? "text-foreground transition-colors duration-fast"
                    : "text-foreground-secondary transition-colors duration-fast group-hover:text-foreground"
                }
              >
                {label}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

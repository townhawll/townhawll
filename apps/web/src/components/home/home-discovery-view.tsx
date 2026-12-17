"use client";

import type { UpcomingWindow } from "@townhawll/content/public-discovery";
import { buttonVariants, cn } from "@townhawll/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { CatalogueEmptyState } from "@/components/catalogue";
import { HomeContentSwitcher } from "./home-content-switcher";
import { HomeDiscoverySection } from "./home-discovery-section";
import { filterCatalogueByFocus, hasAnyHomepageData } from "./home-helpers";
import { HomeSidebar } from "./home-sidebar";
import type { HomeContentFocus, HomepageCatalogueData } from "./home-types";
import { HypedSection } from "./hyped-section";

export interface HomeDiscoveryViewProps {
  data: HomepageCatalogueData;
  defaultFocus?: HomeContentFocus | undefined;
  initialFocus: HomeContentFocus;
  isAuthenticated: boolean;
  upcomingWindow?: UpcomingWindow | undefined;
}

export function HomeDiscoveryView({
  data,
  defaultFocus = "all",
  initialFocus,
  isAuthenticated,
  upcomingWindow = "all",
}: HomeDiscoveryViewProps) {
  const router = useRouter();
  const [prevInitialFocus, setPrevInitialFocus] = useState(initialFocus);
  const [focus, setFocus] = useState<HomeContentFocus>(initialFocus);
  const hasData = hasAnyHomepageData(data);

  if (prevInitialFocus !== initialFocus) {
    setPrevInitialFocus(initialFocus);
    setFocus(initialFocus);
  }

  function handleFocusChange(nextFocus: HomeContentFocus) {
    setFocus(nextFocus);
    const params = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : "",
    );
    if (nextFocus === defaultFocus) {
      params.delete("focus");
    } else {
      params.set("focus", nextFocus);
    }
    const query = params.toString();
    router.replace(query ? `/?${query}` : "/", { scroll: false });
  }

  function handleWindowChange(nextWindow: UpcomingWindow) {
    const params = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : "",
    );
    if (nextWindow === "all") {
      params.delete("window");
    } else {
      params.set("window", nextWindow);
    }
    const query = params.toString();
    router.replace(query ? `/?${query}` : "/", { scroll: false });
  }

  if (!hasData) {
    return (
      <div className="space-y-8">
        <header className="space-y-2 border-b border-border-subtle pb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Discover Games, Movies &amp; Shows
          </h1>
          <p className="max-w-2xl text-sm text-foreground-secondary">
            Track what you are excited for, organize collections, and explore
            published titles across TownHawll.
          </p>
        </header>

        {focus !== "all" || defaultFocus !== "all" ? (
          <HomeContentSwitcher onChange={handleFocusChange} value={focus} />
        ) : null}

        <CatalogueEmptyState
          action={
            !isAuthenticated ? (
              <div className="flex items-center gap-2">
                <Link
                  className={buttonVariants({ size: "sm", variant: "primary" })}
                  href="/signup"
                >
                  Sign Up
                </Link>
                <Link
                  className={buttonVariants({ size: "sm", variant: "ghost" })}
                  href="/login"
                >
                  Sign In
                </Link>
              </div>
            ) : null
          }
          description={
            focus === "games"
              ? "No published games are available yet."
              : focus === "screen"
                ? "No published movies or shows are available yet."
                : "Published games, movies, and shows will appear here once approved and published."
          }
          title="Catalogue titles are on the way"
        />
      </div>
    );
  }

  const hypedItems = filterCatalogueByFocus(data.hyped, focus);
  const recentlyReleasedItems = filterCatalogueByFocus(
    data.recentlyReleased,
    focus,
  );
  const discoverMoreItems = filterCatalogueByFocus(data.discoverMore, focus);
  const comingSoonItems = filterCatalogueByFocus(data.comingSoon, focus);
  const hasSidebar = comingSoonItems.length > 0 || upcomingWindow !== "all";

  return (
    <div className="relative space-y-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-24 h-64 bg-[radial-gradient(ellipse_65%_50%_at_50%_0%,rgba(255,255,255,0.035),transparent_70%)]"
      />

      <h1 className="sr-only">Discover on TownHawll</h1>

      <HomeContentSwitcher onChange={handleFocusChange} value={focus} />

      <div
        className={cn(
          "relative grid grid-cols-1 gap-8",
          hasSidebar &&
            "lg:grid-cols-[minmax(0,1fr)_270px] lg:gap-12 xl:grid-cols-[minmax(0,1fr)_290px]",
        )}
      >
        <div className="min-w-0 space-y-8">
          <HypedSection focus={focus} items={hypedItems} />

          <HomeDiscoverySection
            focus={focus}
            heading="Recently Released"
            items={recentlyReleasedItems}
            maxItems={10}
            viewAllHref="/browse?sort=recent"
          />

          <HomeDiscoverySection
            focus={focus}
            heading="Discover More"
            items={discoverMoreItems}
            maxItems={10}
            viewAllHref="/browse"
          />
        </div>

        {hasSidebar ? (
          <HomeSidebar
            comingSoon={comingSoonItems}
            focus={focus}
            onWindowChange={handleWindowChange}
            upcomingWindow={upcomingWindow}
          />
        ) : null}
      </div>
    </div>
  );
}

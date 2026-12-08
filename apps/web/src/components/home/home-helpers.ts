import type { CatalogueTitleItem } from "../catalogue/catalogue-types";
import type { HomeContentFocus, HomepageCatalogueData } from "./home-types";

export type OnboardingContentFocus = "GAMES" | "SCREEN" | "BOTH";

export function resolveInitialContentFocus(
  requestedFocus?: string | null,
  profileFocus?: OnboardingContentFocus | null,
): HomeContentFocus {
  const normalized = requestedFocus?.trim().toLowerCase();
  if (
    normalized === "all" ||
    normalized === "games" ||
    normalized === "screen"
  ) {
    return normalized;
  }

  if (profileFocus === "GAMES") return "games";
  if (profileFocus === "SCREEN") return "screen";
  return "all";
}

export function filterCatalogueByFocus(
  items: readonly CatalogueTitleItem[],
  focus: HomeContentFocus,
): CatalogueTitleItem[] {
  if (focus === "games") {
    return items.filter((item) => item.kind === "GAME");
  }
  if (focus === "screen") {
    return items.filter(
      (item) => item.kind === "MOVIE" || item.kind === "SERIES",
    );
  }
  return [...items];
}

export function hasAnyHomepageData(data: HomepageCatalogueData): boolean {
  return (
    data.hyped.length > 0 ||
    data.recentlyReleased.length > 0 ||
    data.discoverMore.length > 0 ||
    data.comingSoon.length > 0
  );
}

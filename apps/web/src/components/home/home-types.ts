import type { CatalogueTitleItem } from "@/components/catalogue";

export type HomeContentFocus = "all" | "games" | "screen";

export interface HomepageCatalogueData {
  comingSoon: readonly CatalogueTitleItem[];
  discoverMore: readonly CatalogueTitleItem[];
  hyped: readonly CatalogueTitleItem[];
  recentlyReleased: readonly CatalogueTitleItem[];
}

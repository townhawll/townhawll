import type { ratingBadge } from "@townhawll/content/audience-pulse";

import type { CatalogueTitleItem } from "@/components/catalogue";

export type GameLibraryStatus =
  "WANT_TO_PLAY" | "PLAYING" | "COMPLETED" | "ABANDONED";

export type ScreenLibraryStatus = "INTERESTED_IN" | "WATCHED";

export type LibraryTrackingStatus = GameLibraryStatus | ScreenLibraryStatus;

export type LibraryContentTab = "all" | "games" | "screen" | "movies" | "shows";

export interface LibraryEntryState {
  allowedStatuses?: readonly LibraryTrackingStatus[] | undefined;
  owned: boolean;
  status: LibraryTrackingStatus | null;
}

export interface LibraryEntryItem {
  id: string;
  isReleased: boolean;
  item: CatalogueTitleItem;
  owned: boolean;
  rating: ReturnType<typeof ratingBadge>;
  status: LibraryTrackingStatus | null;
  updatedAt: string;
}

export interface LibraryCounts {
  all: number;
  byStatus: Partial<Record<LibraryTrackingStatus, number>>;
  games: number;
  movies: number;
  ownedGames: number;
  screen: number;
  shows: number;
}

export interface LibraryFilterState {
  ownedOnly: boolean;
  page: number;
  query: string;
  status: LibraryTrackingStatus | null;
  tab: LibraryContentTab;
}

export interface LibraryTitleTrackingProps {
  initialState: LibraryEntryState;
  isAuthenticated: boolean;
  isBackendAvailable: boolean;
  isReleased: boolean;
  kind: CatalogueTitleItem["kind"];
  loginHref: string;
  onSaveState?: (nextState: LibraryEntryState) => Promise<LibraryEntryState>;
  titleId: string;
  titleName: string;
}

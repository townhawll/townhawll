import type { ratingBadge } from "@townhawll/content/audience-pulse";

import type { CatalogueTitleItem } from "@/components/catalogue";

export type GameLibraryStatus =
  "WANT_TO_PLAY" | "PLAYING" | "COMPLETED" | "ABANDONED";

export type ScreenLibraryStatus = "INTERESTED_IN" | "WATCHED";

export type LibraryTrackingStatus = GameLibraryStatus | ScreenLibraryStatus;

export type LibraryViewId =
  | "all"
  | "games"
  | "movies"
  | "shows"
  | "playing"
  | "want_to_play"
  | "completed"
  | "abandoned"
  | "owned"
  | "interested_in"
  | "watched"
  | "upcoming";

export type LibrarySortOption = "updated" | "added" | "title" | "release";

export type LibraryLayoutMode = "grid" | "list";

export interface LibraryEntryState {
  allowedStatuses?: readonly LibraryTrackingStatus[] | undefined;
  owned: boolean;
  status: LibraryTrackingStatus | null;
}

export interface LibraryEntryItem {
  createdAt?: string | undefined;
  id: string;
  isReleased: boolean;
  item: CatalogueTitleItem;
  owned: boolean;
  rating: ReturnType<typeof ratingBadge>;
  releaseDateSortKey?: string | null | undefined;
  status: LibraryTrackingStatus | null;
  updatedAt: string;
}

export interface LibraryCounts {
  all: number;
  byStatus: Partial<Record<LibraryTrackingStatus, number>>;
  games: number;
  movies: number;
  ownedGames: number;
  shows: number;
  upcoming?: number | undefined;
}

export interface LibraryFilterState {
  page: number;
  query: string;
  sort: LibrarySortOption;
  view: LibraryViewId;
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

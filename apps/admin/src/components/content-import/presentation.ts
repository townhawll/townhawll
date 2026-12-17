import type { DiscoverySummary } from "@townhawll/content/discovery-contracts";
import type { DuplicateCheckResult } from "@townhawll/content";

export const CONTENT_LABELS = {
  GAME: "Games",
  MOVIE: "Movies",
  SERIES: "Series",
} as const;
const gameCategoryLabels: Record<string, string> = {
  MAIN_GAME: "Main game",
  DLC: "DLC",
  EXPANSION: "Expansion",
  STANDALONE_EXPANSION: "Standalone expansion",
  REMAKE: "Remake",
  REMASTER: "Remaster",
  EDITION: "Edition",
  BUNDLE: "Commercial bundle · Unsupported",
  OTHER: "Game · Classification to review",
};
export const gameCategoryLabel = (category: string) =>
  gameCategoryLabels[category] ?? category;

export function certificationLabels(
  certifications: readonly {
    country: string | null;
    system: string | null;
    certification: string;
  }[],
): string[] {
  return [
    ...new Set(
      certifications
        .filter((item) => item.certification.trim())
        .map(
          (item) =>
            `${item.country ?? "Unknown region"}: ${item.certification}${item.system ? ` (${item.system})` : ""}`,
        ),
    ),
  ];
}
export function releaseLabel(date: DiscoverySummary["releaseDate"]): string {
  if (date.state !== "known") return "Release unknown";
  const value = date.value;
  if (value.precision === "DAY") return value.date;
  if (value.precision === "YEAR") return String(value.year);
  if (value.precision === "QUARTER") return `Q${value.quarter} ${value.year}`;
  return `${value.year}-${String(value.month).padStart(2, "0")}`;
}
export function catalogueStatus(result: DuplicateCheckResult): string {
  if (result.exact.length) {
    if (result.exact.some((match) => match.deleted)) return "Deleted";
    if (result.exact.length > 1) return "Existing Matches";
    if (result.exact[0]?.children?.length) return "Existing Game Content";
    const value = result.exact[0]!.publicationStatus;
    return value[0] + value.slice(1).toLowerCase();
  }
  return result.possible.length || result.truncated
    ? "Possible Match"
    : "Not Imported";
}
export function canGenerateCandidate(result: DuplicateCheckResult): boolean {
  return !result.exact.length && !result.possible.length && !result.truncated;
}
export type RequestState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; data: T };

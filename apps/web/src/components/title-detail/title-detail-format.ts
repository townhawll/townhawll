import type { TitleDetailData, TitleDetailFact } from "./title-detail-types";

export function formatRuntimeMinutes(minutes?: number | null): string | null {
  if (
    typeof minutes !== "number" ||
    !Number.isFinite(minutes) ||
    minutes <= 0
  ) {
    return null;
  }

  const wholeMinutes = Math.round(minutes);
  const hours = Math.floor(wholeMinutes / 60);
  const remainingMinutes = wholeMinutes % 60;

  if (hours === 0) return `${remainingMinutes}m`;
  if (remainingMinutes === 0) return `${hours}h`;
  return `${hours}h ${remainingMinutes}m`;
}

export function formatSeasonsCount(count?: number | null): string | null {
  if (typeof count !== "number" || !Number.isInteger(count) || count <= 0) {
    return null;
  }

  return count === 1 ? "1 Season" : `${count} Seasons`;
}

export function buildTitleHeroMetaItems(
  data: TitleDetailData,
): TitleDetailFact[] {
  const items: TitleDetailFact[] = [];

  if (data.kind === "GAME") {
    if (data.releaseDateLabel?.trim()) {
      items.push({ label: "Release", value: data.releaseDateLabel.trim() });
    }
    if (data.platforms && data.platforms.length > 0) {
      items.push({
        label: "Platforms",
        value: data.platforms.slice(0, 3).join(", "),
      });
    }
    if (data.developers && data.developers.length > 0) {
      items.push({
        label: data.developers.length > 1 ? "Developers" : "Developer",
        value: data.developers
          .slice(0, 2)
          .map((d) => d.name)
          .join(", "),
      });
    }
    return items;
  }

  if (data.kind === "MOVIE") {
    if (data.director?.trim()) {
      items.push({ label: "Directed by", value: data.director.trim() });
    }
    const runtime = formatRuntimeMinutes(data.runtimeMinutes);
    if (runtime) {
      items.push({ label: "Runtime", value: runtime });
    }
    if (data.language?.trim()) {
      items.push({ label: "Language", value: data.language.trim() });
    }
    return items;
  }

  const seasons = formatSeasonsCount(data.seasonsCount);
  if (seasons) {
    items.push({ label: "Seasons", value: seasons });
  }
  if (data.statusLabel?.trim()) {
    items.push({ label: "Status", value: data.statusLabel.trim() });
  }
  if (data.language?.trim()) {
    items.push({ label: "Language", value: data.language.trim() });
  }
  return items;
}

export function buildTitleFactItems(data: TitleDetailData): TitleDetailFact[] {
  const facts: TitleDetailFact[] = [];

  if (data.releaseDateLabel?.trim()) {
    facts.push({ label: "Release Date", value: data.releaseDateLabel.trim() });
  } else if (
    typeof data.releaseYear === "number" &&
    Number.isInteger(data.releaseYear) &&
    data.releaseYear > 0
  ) {
    facts.push({ label: "Release Year", value: String(data.releaseYear) });
  }

  if (data.kind === "GAME") {
    if (data.platforms && data.platforms.length > 0) {
      facts.push({ label: "Platforms", value: data.platforms.join(", ") });
    }
    if (data.gameModes && data.gameModes.length > 0) {
      facts.push({ label: "Game Modes", value: data.gameModes.join(", ") });
    }
    if (data.franchise?.trim()) {
      facts.push({ label: "Franchise", value: data.franchise.trim() });
    }
  } else if (data.kind === "MOVIE") {
    if (data.director?.trim()) {
      facts.push({ label: "Director", value: data.director.trim() });
    }
    const runtime = formatRuntimeMinutes(data.runtimeMinutes);
    if (runtime) {
      facts.push({ label: "Runtime", value: runtime });
    }
  } else {
    const seasons = formatSeasonsCount(data.seasonsCount);
    if (seasons) {
      facts.push({ label: "Seasons", value: seasons });
    }
  }

  if (data.statusLabel?.trim()) {
    facts.push({ label: "Status", value: data.statusLabel.trim() });
  }
  if (data.language?.trim()) {
    facts.push({ label: "Language", value: data.language.trim() });
  }
  if (data.country?.trim()) {
    facts.push({ label: "Country", value: data.country.trim() });
  }

  return facts;
}

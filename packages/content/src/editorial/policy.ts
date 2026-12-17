import type { TitleDetailsCandidate } from "@townhawll/integrations/catalogue-candidates";
import type { EditorialCandidate, EditorialDocument } from "./contracts.ts";
import {
  classifyVideoLabel,
  isSeasonPromotion,
  providerVideoTitleConflict,
  selectionContext,
} from "@townhawll/integrations/selection";

/** Product scope for editorial availability. Original provider evidence stays in source. */
export function indiaWatchProviders(
  rows: Extract<
    TitleDetailsCandidate["watchProviders"],
    { state: "known" }
  >["value"],
) {
  const result = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.regionCode !== "IN") continue;
    const name = row.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const label = /^(amazon)?primevideo(withads)?$/.test(name)
      ? "Prime Video"
      : /^(jiohotstar|hotstar|disneyplushotstar|disneyhotstar)$/.test(name)
        ? "JioHotstar"
        : name === "netflix"
          ? "Netflix"
          : name === "crunchyroll"
            ? "Crunchyroll"
            : name === "sonyliv"
              ? "SonyLIV"
              : name === "zee5"
                ? "ZEE5"
                : /^(appletvplus|appletv\+)$/.test(
                      row.name.toLowerCase().replace(/\s/g, ""),
                    )
                  ? "Apple TV+"
                  : /^(youtube|youtubepremium)$/.test(name)
                    ? "YouTube"
                    : null;
    if (!label) continue;
    const key = `${label}:${row.accessType}`;
    if (!result.has(key)) result.set(key, { ...row, name: label });
  }
  return [...result.values()];
}

/** A one-season series uses its title poster; specials do not count as a season. */
export function hasMultipleSeasons(
  source: EditorialCandidate,
  excludedSeasonKeys?: ReadonlySet<string>,
) {
  if (source.title.type !== "SERIES") return false;
  const count = source.title.metadata.numberOfSeasons;
  const knownSeasons =
    source.seasons.state === "known"
      ? source.seasons.value.filter(
          (s) =>
            !excludedSeasonKeys?.has(
              `${s.identity.provider}:${s.identity.entity}:${s.identity.id}`,
            ),
        )
      : [];
  const known = new Set(
    knownSeasons.filter((s) => s.seasonNumber > 0).map((s) => s.seasonNumber),
  ).size;
  if (excludedSeasonKeys?.size && source.seasons.state === "known") {
    return known > 1;
  }
  return known > 1 || (count.state === "known" && count.value > 1);
}

/** Accept only supported video hosts; never fetch an arbitrary editor-supplied URL. */
export function parseEditorialVideoUrl(
  input: string,
): { platform: "YouTube" | "Vimeo"; externalKey: string } | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return null;
    const host = url.hostname.toLowerCase();
    if (
      ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(
        host,
      )
    ) {
      const key =
        host === "youtu.be"
          ? url.pathname.slice(1)
          : url.pathname === "/watch"
            ? url.searchParams.get("v")
            : /^\/embed\/[A-Za-z0-9_-]{11}$/.test(url.pathname)
              ? url.pathname.split("/")[2]
              : null;
      return key && /^[A-Za-z0-9_-]{11}$/.test(key)
        ? { platform: "YouTube", externalKey: key }
        : null;
    }
    if (["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(host)) {
      const key = url.pathname.replace(/^\/video\//, "").replace(/^\//, "");
      return /^[1-9]\d{0,11}$/.test(key)
        ? { platform: "Vimeo", externalKey: key }
        : null;
    }
  } catch {
    /* Invalid URL, not a network failure. */
  }
  return null;
}

export function eligibleEditorialProviderVideos(document: EditorialDocument) {
  const selection = document.source.recommendations?.video;
  const { names } = selectionContext(document.source.title);
  return [
    ...(selection?.recommended ? [selection.recommended] : []),
    ...(selection?.alternatives ?? []),
  ].filter(
    (video) =>
      !providerVideoTitleConflict(
        video.metadataVerified
          ? (video.externalEvidence?.title ?? "")
          : (video.candidate.name ?? ""),
        names,
      ),
  );
}

/** A short editorial shortlist, rather than the provider's complete video inventory. */
export function editorialProviderVideos(document: EditorialDocument) {
  const all = eligibleEditorialProviderVideos(document);
  const shortlist = all.filter(
    (video) =>
      !!classifyVideoLabel(video.candidate.name ?? "") &&
      !/\b(countdown|tickets?|in (?:cinemas|theaters) now|tv spot|clip|trailer reaction)\b/i.test(
        video.candidate.name ?? "",
      ) &&
      video.category &&
      [
        "TRAILER",
        "TEASER",
        ...(document.source.title.type === "GAME" ? ["GAMEPLAY"] : []),
      ].includes(video.category),
  );
  const chosen = new Map<string, (typeof all)[number]>();
  for (const category of ["TRAILER", "TEASER", "GAMEPLAY"]) {
    const video = shortlist.find(
      (v) =>
        v.category === category && !editorialSeasonPromotion(document, v.key),
    );
    if (video) chosen.set(video.key, video);
    const seasonal = shortlist.find(
      (v) =>
        v.category === category && editorialSeasonPromotion(document, v.key),
    );
    if (seasonal) chosen.set(seasonal.key, seasonal);
  }
  // Keep already saved selections editable even when they fall outside the shortlist.
  for (const video of all)
    if (document.edits.selectedVideos.includes(video.key))
      chosen.set(video.key, video);
  return [...chosen.values()];
}
export function editorialSeasonPromotion(
  document: EditorialDocument,
  key: string,
) {
  if (document.source.title.type !== "SERIES") return false;
  const match = eligibleEditorialProviderVideos(document).find(
    (video) => video.key === key,
  );
  return (
    !!match &&
    [match.candidate.name, match.externalEvidence?.title].some(
      (label) => label && isSeasonPromotion(label),
    )
  );
}

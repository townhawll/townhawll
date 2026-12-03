import type {
  MediaCandidate,
  Provenance,
  VideoCandidate,
} from "../../contracts.ts";
import type { IgdbGame } from "./schemas.ts";
import { classifyVideoLabel } from "../../selection/videos.ts";
import { clean, known, missing } from "./values.ts";

export function media(raw: IgdbGame, source: Provenance): MediaCandidate[] {
  const candidates: MediaCandidate[] = [];
  function add(
    images: NonNullable<IgdbGame["artworks"]>,
    sourceType: "COVER" | "ARTWORK" | "SCREENSHOT",
  ) {
    for (const image of images)
      candidates.push({
        owner: { kind: "TITLE", identity: source.identity },
        purpose: sourceType === "COVER" ? "POSTER" : null,
        sourceType,
        providerAssetId: image.image_id,
        providerRecordId: image.id ? String(image.id) : null,
        sourceUrl: `https://images.igdb.com/igdb/image/upload/t_original/${image.image_id}.jpg`,
        width: image.width || null,
        height: image.height || null,
        languageCode: null,
        provenance: source,
      });
  }
  if (raw.cover) add([raw.cover], "COVER");
  add(raw.artworks ?? [], "ARTWORK");
  add(raw.screenshots ?? [], "SCREENSHOT");
  return candidates;
}
export function videos(raw: IgdbGame, source: Provenance) {
  if (raw.videos == null) return missing();
  return known<VideoCandidate[]>(
    raw.videos.map((video): VideoCandidate => {
      const label = classifyVideoLabel(video.name ?? "");
      return {
        platform: "YouTube",
        externalKey: video.video_id,
        providerVideoId: String(video.id),
        name: clean(video.name),
        type:
          label &&
          label.category !== "OTHER" &&
          (label.category === "GAMEPLAY" ||
            !["Trailer", "Teaser"].includes(label.label))
            ? {
                ...known(label.category, source),
                certainty: "INFERRED",
                evidence: [`IGDB video title suggests ${label.label}.`],
              }
            : missing("UNSUPPORTED"),
        official: missing("UNSUPPORTED"),
        languageCode: missing("UNSUPPORTED"),
        provenance: source,
      };
    }),
    source,
  );
}

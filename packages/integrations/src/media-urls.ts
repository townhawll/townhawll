import type { MediaCandidate } from "./contracts.ts";
import { isSupportedMediaSource } from "./selection/media.ts";

/** Provider thumbnails only; no download, processing or storage side effects. */
export function providerPreviewImageUrl(
  image: MediaCandidate,
  size: "thumbnail" | "preview" = "thumbnail",
): string | null {
  if (!isSupportedMediaSource(image)) return null;
  const url = new URL(image.sourceUrl);
  if (image.provenance.identity.provider === "TMDB")
    url.pathname = url.pathname.replace(
      /^\/t\/p\/[^/]+\//,
      size === "thumbnail" ? "/t/p/w185/" : "/t/p/w780/",
    );
  else if (image.provenance.identity.provider === "IGDB")
    url.pathname = url.pathname.replace(
      /\/t_[^/]+\//,
      size === "thumbnail" ? "/t_cover_big/" : "/t_720p/",
    );
  // Steam CDN paths have no interchangeable, documented size token here.
  return url.toString();
}

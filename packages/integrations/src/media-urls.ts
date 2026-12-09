import type { MediaCandidate, VideoCandidate } from "./contracts.ts";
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

/** Embed only supported platform IDs; never pass an arbitrary source URL to an iframe. */
export function providerVideoEmbedUrl(
  video: Pick<VideoCandidate, "platform" | "externalKey">,
): string | null {
  if (
    video.platform.toLowerCase() === "youtube" &&
    /^[A-Za-z0-9_-]{11}$/.test(video.externalKey)
  )
    return `https://www.youtube-nocookie.com/embed/${video.externalKey}?rel=0&playsinline=1`;
  if (
    video.platform.toLowerCase() === "vimeo" &&
    /^[1-9]\d{0,11}$/.test(video.externalKey)
  )
    return `https://player.vimeo.com/video/${video.externalKey}?dnt=1`;
  return null;
}

export function providerVideoThumbnailUrl(
  video: Pick<VideoCandidate, "platform" | "externalKey">,
): string | null {
  return video.platform.toLowerCase() === "youtube" &&
    /^[A-Za-z0-9_-]{11}$/.test(video.externalKey)
    ? `https://i.ytimg.com/vi/${video.externalKey}/mqdefault.jpg`
    : null;
}

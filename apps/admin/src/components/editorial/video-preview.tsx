import { Film } from "lucide-react";
import { providerVideoEmbedUrl } from "@townhawll/integrations/media-urls";
import type { VideoCandidate } from "@townhawll/integrations/contracts";

export function VideoPreview({
  video,
}: Readonly<{
  video: Pick<VideoCandidate, "platform" | "externalKey" | "name">;
}>) {
  const src = providerVideoEmbedUrl(video);
  if (!src)
    return (
      <div className="flex aspect-video min-h-50 items-center justify-center rounded-md bg-surface-2 text-xs text-foreground-muted">
        <Film className="mr-2 size-4" aria-hidden="true" />
        Video preview unavailable
      </div>
    );
  return (
    <div className="relative aspect-video min-h-50 overflow-hidden rounded-md border border-border-subtle bg-black">
      <iframe
        key={src}
        src={src}
        title={`Preview: ${video.name ?? "video"}`}
        className="absolute inset-0 h-full w-full"
        loading="lazy"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}

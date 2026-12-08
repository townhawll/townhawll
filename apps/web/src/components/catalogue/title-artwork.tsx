"use client";

import { cn } from "@townhawll/ui";
import { Film, Gamepad2, Tv } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import type {
  CatalogueArtworkAspectRatio,
  CatalogueMediaKind,
} from "./catalogue-types";

export interface TitleArtworkProps {
  alt: string;
  aspectRatio?: CatalogueArtworkAspectRatio | undefined;
  className?: string | undefined;
  kind?: CatalogueMediaKind | undefined;
  priority?: boolean | undefined;
  sizes?: string | undefined;
  src?: string | null | undefined;
}

const ASPECT_CLASSES: Record<CatalogueArtworkAspectRatio, string> = {
  landscape: "aspect-video",
  portrait: "aspect-[2/3]",
};

function FallbackIcon({ kind }: { kind?: CatalogueMediaKind | undefined }) {
  if (kind === "GAME") {
    return <Gamepad2 aria-hidden="true" className="size-6" />;
  }
  if (kind === "SERIES") {
    return <Tv aria-hidden="true" className="size-6" />;
  }
  return <Film aria-hidden="true" className="size-6" />;
}

export function TitleArtwork({
  alt,
  aspectRatio = "portrait",
  className,
  kind,
  priority = false,
  sizes = "(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 220px",
  src,
}: TitleArtworkProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmedSrc = src?.trim() || null;
  const showImage = Boolean(trimmedSrc && failedSrc !== trimmedSrc);
  const isRemoteUrl = Boolean(trimmedSrc && /^https?:\/\//i.test(trimmedSrc));

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-sm bg-surface-2",
        ASPECT_CLASSES[aspectRatio],
        className,
      )}
    >
      {showImage && trimmedSrc ? (
        <Image
          alt={alt}
          className="object-cover"
          fill
          onError={() => setFailedSrc(trimmedSrc)}
          priority={priority}
          sizes={sizes}
          src={trimmedSrc}
          unoptimized={isRemoteUrl}
        />
      ) : (
        <div
          aria-label={alt}
          className="flex size-full flex-col items-center justify-center rounded-sm border border-border-subtle bg-surface-2 text-foreground-disabled"
          role="img"
        >
          <FallbackIcon kind={kind} />
        </div>
      )}
    </div>
  );
}

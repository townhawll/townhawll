"use client";
import Image from "next/image";
import { ImageOff } from "lucide-react";
import { useState } from "react";
import { cn } from "@townhawll/ui";

export function PreviewImage({
  src,
  title,
  className,
  hero = false,
}: Readonly<{
  src: string | null;
  title: string;
  className?: string;
  hero?: boolean;
}>) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2 text-foreground-muted",
        hero ? "aspect-video w-full" : "aspect-[2/3]",
        className,
      )}
    >
      {src && failed !== src ? (
        <Image
          alt={title}
          className="h-full w-full object-contain"
          height={hero ? 440 : 270}
          width={hero ? 780 : 180}
          loading="lazy"
          onError={() => setFailed(src)}
          src={src}
          unoptimized
        />
      ) : (
        <>
          <ImageOff aria-hidden="true" className="size-5" />
          <span className="sr-only">No image available</span>
        </>
      )}
    </div>
  );
}

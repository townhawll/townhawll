"use client";

import { cn } from "@townhawll/ui";
import Image from "next/image";
import { useState } from "react";

import { TownHawllLogo } from "@/components/brand/townhawll-logo";

export function CollectionCover({
  src,
  className,
  eager = false,
}: {
  src?: string | null | undefined;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div
      className={cn(
        "relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-black",
        className,
      )}
    >
      {src && failed !== src ? (
        <Image
          alt=""
          fill
          unoptimized
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          src={src}
          className="object-cover"
          onError={() => setFailed(src)}
        />
      ) : (
        <TownHawllLogo
          decorative
          className="h-auto w-[42%] max-w-56 opacity-90"
        />
      )}
    </div>
  );
}

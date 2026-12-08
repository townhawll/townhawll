import { cn } from "@townhawll/ui";
import Image from "next/image";

export interface TownHawllLogoProps {
  className?: string;
  decorative?: boolean;
  priority?: boolean;
  variant?: "full" | "mark";
}

export function TownHawllLogo({
  className,
  decorative = false,
  priority = false,
  variant = "full",
}: TownHawllLogoProps) {
  if (variant === "mark") {
    return (
      <Image
        alt={decorative ? "" : "TownHawll"}
        aria-hidden={decorative || undefined}
        className={cn("h-7 w-auto shrink-0 select-none", className)}
        height={128}
        priority={priority}
        src="/brand/townhawll-logo-mark.png"
        width={144}
      />
    );
  }

  return (
    <Image
      alt={decorative ? "" : "TownHawll"}
      aria-hidden={decorative || undefined}
      className={cn("h-6 w-auto shrink-0 select-none", className)}
      height={96}
      priority={priority}
      src="/brand/townhawll-logo-full.png"
      width={502}
    />
  );
}

import { Button, cn } from "@townhawll/ui";
import { Flame, FolderPlus, Play } from "lucide-react";

export interface TitleActionPanelProps {
  className?: string | undefined;
  hasTrailer?: boolean | undefined;
  showTrailer?: boolean | undefined;
}

export function TitleTrailerButton({
  className,
}: {
  className?: string | undefined;
}) {
  const isProductionPlaceholder = process.env.NODE_ENV === "production";

  return (
    <Button
      className={cn(
        "border-border-default bg-background/80 text-foreground hover:bg-surface-2",
        className,
      )}
      disabled={isProductionPlaceholder}
      size="sm"
      type="button"
      variant="secondary"
    >
      <Play aria-hidden="true" className="size-3.5 fill-current" />
      <span>Watch trailer</span>
    </Button>
  );
}

export function TitleActionPanel({
  className,
  hasTrailer = false,
  showTrailer = true,
}: TitleActionPanelProps) {
  // Presentation-only until interest, collection, and media handlers are wired.
  const isProductionPlaceholder = process.env.NODE_ENV === "production";

  return (
    <div
      aria-label="Title actions"
      className={cn(
        "flex flex-col gap-2.5 sm:flex-row lg:w-56 lg:flex-col",
        className,
      )}
    >
      <Button
        className="w-full justify-center"
        disabled={isProductionPlaceholder}
        size="md"
        type="button"
        variant="primary"
      >
        <Flame aria-hidden="true" className="size-4" />
        <span>High-key interested</span>
      </Button>

      <Button
        className="w-full justify-center"
        disabled={isProductionPlaceholder}
        size="md"
        type="button"
        variant="secondary"
      >
        <FolderPlus aria-hidden="true" className="size-4" />
        <span>Low-key collection</span>
      </Button>

      {showTrailer && hasTrailer ? (
        <Button
          className="w-full justify-center"
          disabled={isProductionPlaceholder}
          size="md"
          type="button"
          variant="ghost"
        >
          <Play aria-hidden="true" className="size-4" />
          <span>Watch trailer</span>
        </Button>
      ) : null}
    </div>
  );
}

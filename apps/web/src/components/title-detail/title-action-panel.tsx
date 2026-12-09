import { Button, cn } from "@townhawll/ui";
import { FolderPlus, Play } from "lucide-react";

import { getCatalogueTitleHref } from "@/components/catalogue";
import {
  LibraryTrackingControls,
  type LibraryEntryState,
} from "@/components/library";
import type { TitleDetailData } from "./title-detail-types";

export interface TitleActionPanelProps {
  className?: string | undefined;
  data: Pick<
    TitleDetailData,
    "hasTrailer" | "id" | "isReleased" | "kind" | "slug" | "title"
  >;
  initialLibraryState?: LibraryEntryState | undefined;
  isAuthenticated?: boolean | undefined;
  isLibraryBackendAvailable?: boolean | undefined;
  showTrailer?: boolean | undefined;
}

export function TitleTrailerButton({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <Button
      className={cn(
        "border-border-default bg-background/80 text-foreground hover:bg-surface-2",
        className,
      )}
      disabled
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
  data,
  initialLibraryState = { owned: false, status: null },
  isAuthenticated = false,
  isLibraryBackendAvailable = false,
  showTrailer = true,
}: TitleActionPanelProps) {
  const canonicalHref = getCatalogueTitleHref(data.kind, data.slug);
  const loginHref = `/login?callbackUrl=${encodeURIComponent(canonicalHref)}`;

  return (
    <div
      aria-label="Title actions"
      className={cn(
        "flex flex-col gap-2.5 sm:flex-row lg:w-56 lg:flex-col",
        className,
      )}
    >
      <LibraryTrackingControls
        initialState={initialLibraryState}
        isAuthenticated={isAuthenticated}
        isBackendAvailable={isLibraryBackendAvailable}
        isReleased={Boolean(data.isReleased)}
        kind={data.kind}
        loginHref={loginHref}
        titleId={data.id}
        titleName={data.title}
      />

      <Button
        className="w-full justify-center"
        disabled
        size="md"
        type="button"
        variant="secondary"
      >
        <FolderPlus aria-hidden="true" className="size-4" />
        <span>Low-key collection</span>
      </Button>

      {showTrailer && data.hasTrailer ? (
        <Button
          className="w-full justify-center"
          disabled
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

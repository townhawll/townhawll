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
    <button
      aria-label="Watch trailer"
      className={cn(
        "inline-flex size-12 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white backdrop-blur-sm transition-transform duration-fast hover:scale-105 hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 disabled:cursor-not-allowed disabled:opacity-80 sm:size-14",
        className,
      )}
      disabled
      title="Watch trailer"
      type="button"
    >
      <Play
        aria-hidden="true"
        className="ml-0.5 size-5 fill-current sm:size-6"
      />
    </button>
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

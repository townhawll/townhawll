import { cn } from "@townhawll/ui";

import { getCatalogueTitleHref } from "@/components/catalogue";
import { CollectionMembership } from "@/components/collections/collection-membership";
import {
  LibraryTrackingControls,
  type LibraryEntryState,
} from "@/components/library";
import type { TitleDetailData } from "./title-detail-types";
import { TitleTrailerDialog } from "./title-trailer-dialog";

export interface TitleActionPanelProps {
  className?: string | undefined;
  data: Pick<
    TitleDetailData,
    "hasTrailer" | "id" | "isReleased" | "kind" | "slug" | "title" | "videos"
  >;
  initialLibraryState?: LibraryEntryState | undefined;
  isAuthenticated?: boolean | undefined;
  isLibraryBackendAvailable?: boolean | undefined;
  showTrailer?: boolean | undefined;
}

export function TitleTrailerButton({
  className,
  title,
  videos,
}: {
  className?: string | undefined;
  title: string;
  videos: NonNullable<TitleDetailData["videos"]>;
}) {
  return (
    <TitleTrailerDialog
      className={className}
      title={title}
      variant="hero"
      videos={videos}
    />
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
  const videos = data.videos ?? [];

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

      <CollectionMembership
        titleId={data.id}
        titleName={data.title}
        signedIn={isAuthenticated}
        loginHref={loginHref}
      />

      {showTrailer && videos.length > 0 ? (
        <TitleTrailerDialog
          title={data.title}
          variant="button"
          videos={videos}
        />
      ) : null}
    </div>
  );
}

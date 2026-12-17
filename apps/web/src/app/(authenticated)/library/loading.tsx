import { CatalogueGridSkeleton } from "@/components/catalogue";

export default function LibraryLoading() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading My Library</span>
      <div className="h-8 w-36 animate-pulse rounded bg-surface-2" />
      <div className="flex flex-col gap-8 lg:flex-row">
        <div className="hidden w-52 shrink-0 space-y-4 lg:block">
          <div className="h-4 w-16 animate-pulse rounded bg-surface-2" />
          <div className="space-y-2">
            <div className="h-8 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-8 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-8 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-8 w-full animate-pulse rounded bg-surface-2" />
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-5">
          <div className="h-9 w-full animate-pulse rounded bg-surface-2" />
          <CatalogueGridSkeleton count={12} />
        </div>
      </div>
    </div>
  );
}

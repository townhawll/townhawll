import { CatalogueGridSkeleton } from "@/components/catalogue";

export default function ProfileLoading() {
  return (
    <div className="mx-auto w-full max-w-5xl py-2 sm:py-4" role="status">
      <span className="sr-only">Loading profile</span>
      <div aria-hidden="true">
        <div className="flex items-start gap-4 pb-6 sm:gap-6">
          <div className="size-16 shrink-0 rounded-full bg-surface-2 sm:size-24" />
          <div className="min-w-0 flex-1 space-y-3 pt-1">
            <div className="h-8 w-2/3 max-w-56 rounded bg-surface-2" />
            <div className="h-4 w-28 rounded bg-surface-2" />
            <div className="h-7 w-44 rounded bg-surface-2" />
          </div>
        </div>
        <div className="mb-5 flex gap-6 border-b border-border-subtle pb-3">
          {[1, 2, 3].map((key) => (
            <div key={key} className="h-4 w-14 rounded bg-surface-2" />
          ))}
        </div>
        <CatalogueGridSkeleton count={5} />
      </div>
    </div>
  );
}

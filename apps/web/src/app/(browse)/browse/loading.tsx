import { CatalogueGridSkeleton } from "@/components/catalogue";

export default function BrowseLoading() {
  return (
    <div className="space-y-5" role="status">
      <span className="sr-only">Loading the catalogue</span>
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="h-8 w-32 rounded bg-surface-2" />
        <div className="h-9 w-full rounded-md bg-surface-2 sm:w-64" />
      </div>
      <div
        aria-hidden="true"
        className="grid gap-7 border-t border-border-subtle pt-5 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[268px_minmax(0,1fr)]"
      >
        <div className="hidden space-y-3 lg:block">
          {[1, 2, 3, 4].map((key) => (
            <div key={key} className="h-10 rounded-md bg-surface-2" />
          ))}
        </div>
        <CatalogueGridSkeleton count={8} />
      </div>
    </div>
  );
}

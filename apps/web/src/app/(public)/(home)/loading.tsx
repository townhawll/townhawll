import {
  CatalogueGridSkeleton,
  CompactTitleCardSkeleton,
} from "@/components/catalogue";

export default function HomeLoading() {
  return (
    <div className="space-y-6" role="status">
      <span className="sr-only">Loading discovery</span>
      <div aria-hidden="true" className="h-9 w-44 rounded-md bg-surface-2" />
      <div
        aria-hidden="true"
        className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_300px]"
      >
        <div className="space-y-4">
          <div className="h-6 w-40 rounded bg-surface-2" />
          <CatalogueGridSkeleton count={6} />
        </div>
        <div className="hidden space-y-3 xl:block">
          <div className="h-6 w-28 rounded bg-surface-2" />
          {[1, 2, 3].map((key) => (
            <CompactTitleCardSkeleton key={key} />
          ))}
        </div>
      </div>
    </div>
  );
}

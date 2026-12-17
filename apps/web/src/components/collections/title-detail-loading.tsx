import { CatalogueGridSkeleton } from "@/components/catalogue";

export function GroupedTitlesLoading({
  franchise = false,
}: {
  franchise?: boolean;
}) {
  return (
    <div className="mx-auto max-w-6xl space-y-4" role="status">
      <span className="sr-only">
        {franchise ? "Loading franchise" : "Loading collection"}
      </span>
      <div aria-hidden="true" className="h-4 w-24 rounded bg-surface-2" />
      <div
        aria-hidden="true"
        className="grid gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-9"
      >
        <div className="space-y-3">
          <div className="h-9 rounded-md bg-surface-2" />
          <div className="hidden h-44 rounded-md bg-surface-2 lg:block" />
        </div>
        <div className="min-w-0 space-y-5">
          {franchise ? (
            <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,40%)] sm:gap-6">
              <div className="space-y-3">
                <div className="h-8 w-2/3 rounded bg-surface-2" />
                <div className="h-4 w-32 rounded bg-surface-2" />
              </div>
              <div className="aspect-video rounded-md bg-surface-2" />
            </div>
          ) : (
            <>
              <div className="aspect-[2/1] max-h-90 rounded-md bg-surface-2 sm:aspect-[21/9]" />
              <div className="h-8 w-2/3 max-w-72 rounded bg-surface-2" />
            </>
          )}
          <div className="border-t border-border-subtle pt-5">
            <CatalogueGridSkeleton count={5} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardLoading() {
  return (
    <div role="status" className="mx-auto max-w-7xl space-y-5">
      <span className="sr-only">Loading dashboard</span>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <div className="h-7 w-28 rounded bg-surface-2" />
          <div className="h-3.5 w-52 rounded bg-surface-2" />
        </div>
        <div className="h-8 w-64 rounded-md bg-surface-2" />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            className="h-24 rounded-lg border border-border-default bg-surface-1"
            key={index}
          />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-72 rounded-lg border border-border-default bg-surface-1" />
        <div className="h-72 rounded-lg border border-border-default bg-surface-1" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-60 rounded-lg border border-border-default bg-surface-1" />
        <div className="h-60 rounded-lg border border-border-default bg-surface-1" />
      </div>
    </div>
  );
}

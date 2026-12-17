export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl space-y-5" role="status">
      <span className="sr-only">Loading reports</span>
      <div aria-hidden="true" className="space-y-5">
        <div className="h-8 w-24 rounded bg-surface-2" />
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-default p-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((key) => (
            <div key={key} className="h-10 rounded bg-surface-2" />
          ))}
        </div>
        <div className="divide-y divide-border-subtle rounded-lg border border-border-default">
          {[1, 2, 3, 4].map((key) => (
            <div key={key} className="flex items-center gap-4 px-4 py-3">
              <div className="h-5 w-16 rounded-full bg-accent/10" />
              <div className="h-4 w-2/5 rounded bg-surface-2" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

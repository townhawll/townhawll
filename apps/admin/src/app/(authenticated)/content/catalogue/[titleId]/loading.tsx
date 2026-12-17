export default function Loading() {
  return (
    <div className="mx-auto max-w-6xl space-y-5" role="status">
      <span className="sr-only">Loading catalogue editor</span>
      <div aria-hidden="true" className="space-y-5">
        <div className="h-4 w-28 rounded bg-surface-2" />
        <div className="flex items-center gap-4">
          <div className="h-20 w-14 rounded bg-surface-2" />
          <div className="h-8 w-3/5 max-w-80 rounded bg-surface-2" />
        </div>
        <div className="flex gap-5 border-b border-border-subtle pb-3">
          {[1, 2, 3, 4].map((key) => (
            <div key={key} className="h-5 w-16 rounded bg-surface-2" />
          ))}
        </div>
        <div className="grid gap-4 rounded-lg border border-border-default p-4 sm:grid-cols-2">
          <div className="h-10 rounded bg-surface-2" />
          <div className="h-10 rounded bg-surface-2" />
          <div className="h-28 rounded bg-surface-2 sm:col-span-2" />
        </div>
      </div>
    </div>
  );
}

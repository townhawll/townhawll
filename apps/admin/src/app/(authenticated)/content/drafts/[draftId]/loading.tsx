export default function Loading() {
  return (
    <div className="min-w-0 space-y-5" role="status">
      <span className="sr-only">Loading editorial draft</span>
      <div aria-hidden="true" className="space-y-5">
        <div className="h-8 w-3/5 max-w-80 rounded bg-surface-2" />
        <div className="grid gap-5 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-7">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1 lg:border-r lg:border-border-subtle lg:pr-5">
            <div className="h-9 rounded bg-accent/10" />
            {[1, 2, 3, 4].map((key) => (
              <div key={key} className="h-9 rounded bg-surface-2" />
            ))}
          </div>
          <div className="space-y-4">
            <div className="h-6 w-32 rounded bg-surface-2" />
            <div className="h-10 rounded bg-surface-2" />
            <div className="h-10 rounded bg-surface-2" />
            <div className="h-24 rounded bg-surface-2" />
          </div>
        </div>
      </div>
    </div>
  );
}

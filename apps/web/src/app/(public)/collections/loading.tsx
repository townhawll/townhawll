export default function CollectionsLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-5" role="status">
      <span className="sr-only">Loading collections…</span>
      <div className="h-9 w-44 animate-pulse rounded bg-surface-2" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {[1, 2, 3].map((key) => (
          <div
            className="aspect-video animate-pulse rounded-md bg-surface-2"
            key={key}
          />
        ))}
      </div>
    </div>
  );
}

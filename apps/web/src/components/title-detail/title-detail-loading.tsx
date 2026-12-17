export default function TitleDetailLoading() {
  return (
    <div role="status">
      <span className="sr-only">Loading title</span>
      <div aria-hidden="true">
        <div className="relative left-1/2 -mt-6 h-[min(56.25vw,78vh)] min-h-[340px] w-screen -translate-x-1/2 bg-surface-1 md:-mt-8" />
        <div className="relative -mt-32 flex flex-col gap-5 border-b border-border-subtle pb-8 sm:-mt-40 sm:flex-row sm:items-end lg:-mt-44">
          <div className="aspect-[2/3] w-28 shrink-0 rounded-md bg-surface-2 sm:w-36 md:w-44 lg:w-48" />
          <div className="min-w-0 flex-1 space-y-3">
            <div className="h-4 w-20 rounded bg-surface-2" />
            <div className="h-8 w-3/4 max-w-80 rounded bg-surface-2" />
            <div className="h-4 w-32 rounded bg-surface-2" />
          </div>
        </div>
      </div>
    </div>
  );
}

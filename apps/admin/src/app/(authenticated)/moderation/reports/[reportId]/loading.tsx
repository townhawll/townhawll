import {
  AdminLoading,
  SkeletonBlock,
  SkeletonDetails,
  SkeletonHeading,
  SkeletonPanel,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-7xl" label="Loading report details">
      <div className="border-b border-border-subtle pb-4">
        <SkeletonHeading back />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(290px,1fr)]">
        <div className="min-w-0 space-y-5">
          <SkeletonPanel>
            <SkeletonBlock className="h-5 w-36" />
            <div className="flex items-center gap-2">
              <SkeletonBlock className="size-8 rounded-full" />
              <SkeletonBlock className="h-4 w-32" />
            </div>
            <SkeletonBlock className="h-24" />
            <SkeletonBlock className="h-4 w-3/4" />
          </SkeletonPanel>
          <SkeletonDetails count={4} />
        </div>
        <div className="min-w-0 space-y-5">
          <SkeletonPanel>
            <SkeletonBlock className="h-5 w-32" />
            <SkeletonBlock className="h-4 w-3/4" />
            <SkeletonBlock className="h-4 w-1/2" />
          </SkeletonPanel>
          <SkeletonDetails count={4} />
        </div>
      </div>
    </AdminLoading>
  );
}

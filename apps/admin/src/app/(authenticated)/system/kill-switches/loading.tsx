import {
  AdminLoading,
  SkeletonBlock,
  SkeletonHeading,
  SkeletonPanel,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-4xl" label="Loading media controls">
      <SkeletonHeading back />
      <div className="space-y-3">
        {[1, 2, 3].map((key) => (
          <SkeletonPanel key={key}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SkeletonBlock className="h-5 w-32" />
              <SkeletonBlock className="h-5 w-20" />
            </div>
            <SkeletonBlock className="h-4 w-4/5 max-w-80" />
            <SkeletonBlock className="h-4 w-32" />
          </SkeletonPanel>
        ))}
      </div>
    </AdminLoading>
  );
}

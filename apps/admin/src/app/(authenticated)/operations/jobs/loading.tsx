import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonPanel,
  SkeletonRows,
  SkeletonTabs,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto max-w-6xl"
      label="Loading catalogue operations"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SkeletonBlock className="h-8 w-3/5 max-w-64" />
        <SkeletonBlock className="h-8 w-28" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[1, 2, 3, 4].map((key) => (
          <SkeletonPanel className="space-y-1 p-3" key={key}>
            <SkeletonBlock className="h-4 w-3/4 max-w-32" />
            <SkeletonBlock className="h-6 w-10" />
          </SkeletonPanel>
        ))}
      </div>
      <div className="rounded-lg border border-border-default p-3">
        <SkeletonBlock className="h-5 w-36" />
      </div>
      <SkeletonTabs count={2} />
      <div className="flex items-end gap-3">
        <SkeletonField className="w-36" />
        <SkeletonBlock className="h-9 w-24" />
      </div>
      <SkeletonRows cells={["w-2/5", "ml-auto w-20", "hidden w-24 sm:block"]} />
    </AdminLoading>
  );
}

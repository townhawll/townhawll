import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
  SkeletonPanel,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-6xl" label="Loading person editor">
      <SkeletonHeading back />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <div className="space-y-6">
          <SkeletonPanel>
            <SkeletonBlock className="h-5 w-28" />
            <SkeletonField />
            <SkeletonField />
            <div className="grid gap-3 sm:grid-cols-2">
              <SkeletonField />
              <SkeletonField />
            </div>
            <SkeletonBlock className="h-24" />
            <SkeletonBlock className="h-9 w-28" />
          </SkeletonPanel>
          <SkeletonPanel>
            <SkeletonBlock className="h-5 w-48" />
            <SkeletonRows cells={["w-40", "ml-auto w-20"]} rows={3} />
          </SkeletonPanel>
        </div>
        <SkeletonPanel>
          <SkeletonBlock className="h-5 w-24" />
          <div className="flex gap-4">
            <SkeletonBlock className="aspect-[2/3] w-24 shrink-0" />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-4 w-3/4" />
              <SkeletonBlock className="h-4 w-1/2" />
            </div>
          </div>
        </SkeletonPanel>
      </div>
    </AdminLoading>
  );
}

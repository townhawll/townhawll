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
    <AdminLoading
      className="mx-auto max-w-6xl"
      label="Loading franchise editor"
    >
      <SkeletonHeading back />
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-40" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)]">
          <div className="max-w-xl space-y-3">
            <SkeletonField />
            <SkeletonField className="max-w-44" />
            <SkeletonBlock className="h-24" />
            <SkeletonBlock className="h-9 w-24" />
          </div>
          <div className="space-y-2">
            <SkeletonBlock className="h-4 w-28" />
            <SkeletonBlock className="aspect-video w-full" />
          </div>
        </div>
      </SkeletonPanel>
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-36" />
        <SkeletonRows cells={["w-36", "ml-auto w-20"]} rows={2} />
      </SkeletonPanel>
    </AdminLoading>
  );
}

import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-6xl" label="Loading people">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-40 flex-1">
          <SkeletonHeading />
        </div>
        <SkeletonBlock className="h-9 w-28" />
      </div>
      <div className="grid gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <SkeletonField className="sm:col-span-2" />
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
      </div>
      <SkeletonRows
        cells={[
          "w-44",
          "hidden w-32 md:block",
          "ml-auto w-14",
          "hidden w-24 sm:block",
          "w-20",
        ]}
        header
      />
    </AdminLoading>
  );
}

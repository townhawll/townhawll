import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-6xl" label="Loading franchises">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-40 flex-1">
          <SkeletonHeading />
        </div>
        <SkeletonBlock className="h-9 w-36" />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SkeletonField className="min-w-44 flex-1 sm:max-w-xs" />
        <SkeletonField className="w-28" />
        <SkeletonField className="w-28" />
        <SkeletonField className="w-32" />
        <SkeletonBlock className="h-9 w-16" />
      </div>
      <SkeletonRows
        cells={["w-40", "ml-auto w-20", "hidden w-20 sm:block", "w-24"]}
        header
      />
    </AdminLoading>
  );
}

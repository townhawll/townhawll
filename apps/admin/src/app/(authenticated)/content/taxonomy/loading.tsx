import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonRows,
  SkeletonTabs,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"
      label="Loading taxonomy management"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <SkeletonBlock className="h-3 w-16" />
          <SkeletonBlock className="h-7 w-52" />
          <SkeletonBlock className="h-4 w-64 max-w-full" />
        </div>
        <SkeletonBlock className="h-9 w-28" />
      </div>
      <SkeletonTabs count={2} />
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1fr)_8rem_9rem_11rem_auto]">
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonBlock className="h-9 w-20" />
      </div>
      <SkeletonRows
        cells={["w-36", "ml-auto w-20", "hidden w-24 sm:block", "w-20"]}
        header
      />
    </AdminLoading>
  );
}

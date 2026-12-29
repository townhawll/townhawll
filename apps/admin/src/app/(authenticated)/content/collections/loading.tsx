import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto max-w-6xl"
      label="Loading editorial collections"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-40 flex-1">
          <SkeletonHeading />
        </div>
        <SkeletonBlock className="h-9 w-36" />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SkeletonField className="min-w-40 flex-1 sm:max-w-sm" />
        <SkeletonField className="w-28" />
        <SkeletonBlock className="h-9 w-16" />
      </div>
      <div className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((key) => (
          <div className="space-y-2" key={key}>
            <SkeletonBlock className="aspect-video w-full" />
            <SkeletonBlock className="h-5 w-2/3" />
            <SkeletonBlock className="h-4 w-24" />
          </div>
        ))}
      </div>
    </AdminLoading>
  );
}

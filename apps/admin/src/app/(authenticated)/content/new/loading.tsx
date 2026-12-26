import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto w-full max-w-7xl"
      label="Loading content import"
    >
      <SkeletonHeading />
      <div className="space-y-3 border-b border-border-default pb-5">
        <SkeletonBlock className="h-5 w-28" />
        <SkeletonBlock className="h-3 w-3/4 max-w-80" />
        <div className="grid gap-2 md:grid-cols-2">
          <SkeletonBlock className="h-10" />
          <SkeletonBlock className="h-10" />
        </div>
      </div>
      <div className="space-y-3 border-y border-border-default py-4">
        <div className="flex flex-wrap items-end gap-3">
          <SkeletonField className="w-60 max-w-full" />
          <SkeletonField className="basis-48 flex-1" />
          <SkeletonBlock className="h-9 w-20" />
        </div>
        <SkeletonBlock className="h-4 w-44" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.2fr)] xl:gap-8">
        <div className="space-y-4 lg:border-r lg:border-border-subtle lg:pr-6">
          <SkeletonBlock className="h-5 w-28" />
          <SkeletonBlock className="h-4 w-3/4 max-w-64" />
        </div>
      </div>
    </AdminLoading>
  );
}

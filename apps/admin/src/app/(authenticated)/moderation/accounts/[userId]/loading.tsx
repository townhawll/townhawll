import {
  AdminLoading,
  SkeletonBlock,
  SkeletonHeading,
  SkeletonPanel,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto max-w-5xl"
      label="Loading account moderation"
    >
      <SkeletonHeading back />
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-40" />
        <SkeletonBlock className="h-4 w-3/4 max-w-80" />
        <SkeletonBlock className="h-9 w-36" />
        <div className="space-y-2 pt-2">
          <SkeletonBlock className="h-5 w-52" />
          <SkeletonRows cells={["w-36", "ml-auto w-20"]} rows={2} />
        </div>
        <SkeletonBlock className="h-5 w-48" />
        <SkeletonBlock className="h-4 w-3/5" />
      </SkeletonPanel>
    </AdminLoading>
  );
}

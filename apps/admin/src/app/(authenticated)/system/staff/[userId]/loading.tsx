import {
  AdminLoading,
  SkeletonBlock,
  SkeletonHeading,
  SkeletonPanel,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-5xl" label="Loading staff account">
      <SkeletonHeading back />
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-32" />
        <SkeletonRows cells={["w-4", "w-3/5 max-w-72"]} rows={4} />
        <SkeletonBlock className="h-4 w-2/3 max-w-80" />
        <SkeletonBlock className="h-9 w-24" />
      </SkeletonPanel>
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-32" />
        <SkeletonBlock className="h-4 w-40" />
        <SkeletonBlock className="h-4 w-28" />
      </SkeletonPanel>
    </AdminLoading>
  );
}

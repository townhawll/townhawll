import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
  SkeletonPanel,
  SkeletonRows,
  SkeletonTabs,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto max-w-5xl"
      label="Loading staff and user management"
    >
      <SkeletonHeading />
      <SkeletonTabs count={2} />
      <SkeletonPanel className="grid items-end gap-3 space-y-0 sm:grid-cols-[minmax(0,2fr)_minmax(10rem,1fr)_auto]">
        <SkeletonField />
        <SkeletonField />
        <SkeletonBlock className="h-9 w-20" />
      </SkeletonPanel>
      <SkeletonRows cells={["w-2/5", "ml-auto w-20", "hidden w-20 sm:block"]} />
    </AdminLoading>
  );
}

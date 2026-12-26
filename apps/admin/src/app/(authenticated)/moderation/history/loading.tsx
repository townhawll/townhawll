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
      className="mx-auto max-w-7xl"
      label="Loading moderation history"
    >
      <SkeletonHeading />
      <SkeletonPanel className="grid items-end gap-3 space-y-0 sm:grid-cols-2 xl:grid-cols-4">
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonBlock className="h-9 w-24" />
      </SkeletonPanel>
      <SkeletonRows
        cells={[
          "w-40",
          "ml-auto w-24",
          "hidden w-28 sm:block",
          "hidden w-20 lg:block",
        ]}
      />
    </AdminLoading>
  );
}

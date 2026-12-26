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
    <AdminLoading className="mx-auto max-w-6xl" label="Loading audit log">
      <SkeletonHeading />
      <SkeletonPanel className="grid items-end gap-3 space-y-0 sm:grid-cols-2 lg:grid-cols-5">
        <SkeletonField className="sm:col-span-2" />
        <SkeletonField />
        <SkeletonField />
        <SkeletonField />
        <SkeletonBlock className="h-9 w-20" />
      </SkeletonPanel>
      <SkeletonRows
        cells={[
          "w-28",
          "w-32",
          "ml-auto w-20",
          "hidden w-28 sm:block",
          "hidden w-16 lg:block",
        ]}
        header
      />
    </AdminLoading>
  );
}

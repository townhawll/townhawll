import {
  AdminLoading,
  SkeletonBlock,
  SkeletonField,
  SkeletonHeading,
  SkeletonPanel,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="max-w-3xl"
      label="Loading editorial collection editor"
    >
      <SkeletonHeading back />
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-32" />
        <SkeletonBlock className="aspect-video w-full max-w-xl" />
        <SkeletonBlock className="h-9 w-32" />
      </SkeletonPanel>
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-28" />
        <SkeletonField className="max-w-xl" />
        <SkeletonBlock className="h-24 max-w-xl" />
      </SkeletonPanel>
      <SkeletonPanel>
        <SkeletonBlock className="h-5 w-28" />
        <SkeletonField />
      </SkeletonPanel>
    </AdminLoading>
  );
}

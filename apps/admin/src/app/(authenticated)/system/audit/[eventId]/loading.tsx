import {
  AdminLoading,
  SkeletonBlock,
  SkeletonDetails,
  SkeletonHeading,
  SkeletonRows,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading className="mx-auto max-w-4xl" label="Loading audit event">
      <SkeletonHeading back />
      <SkeletonDetails count={6} />
      <div className="space-y-3">
        <SkeletonBlock className="h-5 w-32" />
        <SkeletonRows cells={["w-36", "ml-auto w-28"]} rows={2} />
      </div>
    </AdminLoading>
  );
}

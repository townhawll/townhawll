import {
  AdminLoading,
  SkeletonDetails,
  SkeletonHeading,
} from "@/components/admin/admin-skeleton";

export default function Loading() {
  return (
    <AdminLoading
      className="mx-auto max-w-4xl"
      label="Loading moderation action"
    >
      <SkeletonHeading back />
      <SkeletonDetails count={6} />
    </AdminLoading>
  );
}

import { Badge } from "@townhawll/ui";

export {
  AdminTable as ModerationTable,
  AdminPagination as ModerationPagination,
} from "@/components/admin/admin-results";
export function ModerationStatus({
  label,
  status,
}: {
  label: string;
  status: string;
}) {
  const variant =
    status === "RESOLVED" || status === "ACTIVE"
      ? "success"
      : status === "BANNED"
        ? "danger"
        : status === "IN_REVIEW" || status === "RESTRICTED"
          ? "warning"
          : "neutral";
  return <Badge variant={variant}>{label}</Badge>;
}

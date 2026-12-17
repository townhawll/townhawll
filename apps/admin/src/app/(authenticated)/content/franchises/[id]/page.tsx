import { PERMISSION } from "@townhawll/auth/permissions";
import { loadAppEnvironment } from "@townhawll/config/server-env";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCurrentPermission } from "@/lib/current-staff";
import { franchiseAdmin } from "@townhawll/content/franchise-admin";
import { franchisePath } from "../shared";
import { FranchiseEditor } from "./editor";

export const metadata = { title: "Manage franchise | TownHawll Admin" };

export default async function FranchisePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [staff, { id }] = await Promise.all([
    requireCurrentPermission(PERMISSION.CONTENT_READ, franchisePath),
    params,
  ]);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) notFound();
  const franchise = await franchiseAdmin.get(staff, id);
  if (!franchise) notFound();

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Link
        href={franchisePath}
        className="inline-flex items-center gap-2 text-sm text-foreground-secondary hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="size-4" /> Franchises
      </Link>
      <FranchiseEditor
        initial={franchise}
        canEdit={staff.permissions.has(PERMISSION.CONTENT_UPDATE)}
        canArchive={staff.permissions.has(PERMISSION.CONTENT_DELETE)}
        publicHref={
          new URL(
            `/franchises/${encodeURIComponent(id)}`,
            loadAppEnvironment().APP_URL,
          ).href
        }
      />
    </div>
  );
}

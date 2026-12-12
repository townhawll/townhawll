import { PERMISSION } from "@townhawll/auth/permissions";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { requireCurrentPermission } from "@/lib/current-staff";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccountModeration } from "../../_components/enforcement";
import { isId, personLabel, reportsPath } from "../../ui";

export const metadata = { title: "Account Moderation | TownHawll Admin" };
export default async function AccountModerationPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    reportsPath,
  );
  const { userId } = await params;
  if (!isId(userId)) notFound();
  const account = await moderationAdmin.account(staff, userId);
  if (!account) notFound();
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link
        href={reportsPath}
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to reports
      </Link>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {personLabel(account)}
        </h1>
        <p className="font-mono text-xs text-foreground-secondary">
          {account.id}
        </p>
        {staff.permissions.has(PERMISSION.STAFF_READ) && (
          <Link
            href={`/system/staff/${account.id}`}
            className="text-sm hover:underline"
          >
            View staff account
          </Link>
        )}
      </header>
      <AccountModeration account={account} staff={staff} />
    </div>
  );
}

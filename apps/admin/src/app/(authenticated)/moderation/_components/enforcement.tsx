import { PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import {
  actionPermission,
  enforcementState,
} from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import Link from "next/link";

import {
  actionLabels,
  dateText,
  enforcementLabels,
  historyPath,
  reportReasonLabels,
  reportsPath,
  reportStatuses,
} from "../ui";
import { ModerationDialog } from "./command-dialog";
import { ModerationStatus } from "./list";

type Account = NonNullable<Awaited<ReturnType<typeof moderationAdmin.account>>>;
type HistoryItem = Awaited<
  ReturnType<typeof moderationAdmin.listHistory>
>["items"][number];
export type ActionSummary = Pick<
  HistoryItem,
  "id" | "type" | "createdAt" | "expiresAt" | "revokedAt" | "reason"
>;

export function ActionRows({
  actions,
  controls,
}: {
  actions: readonly ActionSummary[];
  controls?: (action: ActionSummary) => React.ReactNode;
}) {
  if (!actions.length)
    return (
      <p className="text-sm text-foreground-secondary">No actions recorded.</p>
    );
  return (
    <ul className="divide-y divide-border-default">
      {actions.map((action) => {
        const state = enforcementState(action);
        return (
          <li
            key={action.id}
            className="flex flex-wrap justify-between gap-2 py-3 text-sm"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`${historyPath}/${action.id}`}
                  className="font-medium hover:underline"
                >
                  {actionLabels[action.type]}
                </Link>
                <ModerationStatus
                  label={enforcementLabels[state]}
                  status={state}
                />
              </div>
              <p className="mt-1 break-words text-foreground-secondary">
                {action.reason}
              </p>
              <p className="text-xs text-foreground-secondary">
                {dateText(action.createdAt)}
                {action.expiresAt && ` · Expires ${dateText(action.expiresAt)}`}
                {action.revokedAt && ` · Revoked ${dateText(action.revokedAt)}`}
              </p>
            </div>
            {controls?.(action)}
          </li>
        );
      })}
    </ul>
  );
}

export function RevokeControl({
  action,
  staff,
  canRevoke,
}: {
  action: ActionSummary;
  staff: StaffContext;
  canRevoke: boolean;
}) {
  if (
    !canRevoke ||
    enforcementState(action) !== "ACTIVE" ||
    !staff.permissions.has(actionPermission(action.type))
  )
    return null;
  const restore =
    action.type === "HIDE_COLLECTION" || action.type === "HIDE_REVIEW";
  return (
    <ModerationDialog
      label={
        restore
          ? action.type === "HIDE_REVIEW"
            ? "Restore review"
            : "Restore collection"
          : action.type === "BAN"
            ? "Revoke ban"
            : "Revoke restriction"
      }
      description={
        restore
          ? "Lift the moderation hide. The original privacy, deletion, and catalogue rules still apply."
          : "Lift this action. Any other active restriction or ban still applies."
      }
      command={{ kind: "revoke", actionId: action.id }}
    />
  );
}

export function AccountModeration({
  account,
  staff,
  reportId,
  canResolve = false,
}: {
  account: Account;
  staff: StaffContext;
  reportId?: string;
  canResolve?: boolean;
}) {
  const base = {
    kind: "enforce" as const,
    targetId: account.id,
    ...(reportId && { reportId }),
  };
  const reportResolution = Boolean(
    reportId &&
    canResolve &&
    staff.permissions.has(PERMISSION.MODERATION_ACTION),
  );
  return (
    <section className="space-y-4 rounded-lg border border-border-default p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Account moderation</h2>
        <ModerationStatus
          status={account.status}
          label={account.status
            .toLowerCase()
            .replace(/^./, (letter) => letter.toUpperCase())}
        />
      </div>
      {account.canEnforce && (
        <div className="flex flex-wrap gap-2">
          {staff.permissions.has(PERMISSION.MODERATION_ACTION) && (
            <ModerationDialog
              label="Issue warning"
              description="Record a warning in the account's moderation history. Account access stays the same."
              command={{ ...base, type: "WARN" }}
              offerResolution={reportResolution}
            />
          )}
          {staff.permissions.has(PERMISSION.MODERATION_RESTRICT_USER) && (
            <ModerationDialog
              label="Temporarily restrict"
              description="Block community changes until the specified expiration. The user can still sign in and browse."
              command={{ ...base, type: "RESTRICT" }}
              offerResolution={reportResolution}
            />
          )}
          {staff.permissions.has(PERMISSION.MODERATION_BAN_USER) && (
            <>
              <ModerationDialog
                label="Temporarily ban"
                description="Block authenticated access, including existing sessions, until the specified expiration."
                command={{ ...base, type: "BAN", temporary: true }}
                destructive
                offerResolution={reportResolution}
              />
              <ModerationDialog
                label="Permanently ban"
                description="Block authenticated access indefinitely. An authorized moderator can revoke this ban."
                command={{ ...base, type: "BAN" }}
                destructive
                offerResolution={reportResolution}
              />
            </>
          )}
        </div>
      )}
      <div>
        <h3 className="text-sm font-semibold">Active restrictions and bans</h3>
        <ActionRows
          actions={account.active}
          controls={(action) => (
            <RevokeControl
              {...{ action, staff }}
              canRevoke={account.canEnforce}
            />
          )}
        />
      </div>
      <div>
        <h3 className="text-sm font-semibold">
          Recent enforcement and warnings
        </h3>
        <ActionRows actions={account.actions} />
        {account.actions.length >= 20 && (
          <Link
            href={`${historyPath}?q=${encodeURIComponent(account.id)}&target=user`}
            className="text-sm hover:underline"
          >
            View enforcement history
          </Link>
        )}
      </div>
      <div>
        <h3 className="text-sm font-semibold">
          Reports against this account ({account.reportsCount})
        </h3>
        {account.reports.length ? (
          <ul className="divide-y divide-border-default text-sm">
            {account.reports.map((report) => (
              <li
                key={report.id}
                className="flex flex-wrap justify-between gap-2 py-2"
              >
                <Link
                  href={`${reportsPath}/${report.id}`}
                  className="hover:underline"
                >
                  {reportReasonLabels[report.reason]}
                </Link>
                <span className="text-foreground-secondary">
                  {reportStatuses[report.status]} · {dateText(report.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-foreground-secondary">
            No reports found.
          </p>
        )}
      </div>
    </section>
  );
}

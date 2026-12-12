import { PERMISSION } from "@townhawll/auth/permissions";
import { contentType, enforcementState } from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { requireCurrentPermission } from "@/lib/current-staff";
import Link from "next/link";
import { notFound } from "next/navigation";

import { RevokeControl } from "../../_components/enforcement";
import { ModerationStatus } from "../../_components/list";
import {
  accountPath,
  actionLabels,
  dateText,
  enforcementLabels,
  historyPath,
  isId,
  personLabel,
  reportsPath,
} from "../../ui";

export const metadata = { title: "Enforcement Detail | TownHawll Admin" };
export default async function EnforcementDetailPage({
  params,
}: {
  params: Promise<{ actionId: string }>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    historyPath,
  );
  const { actionId } = await params;
  if (!isId(actionId)) notFound();
  const action = await moderationAdmin.action(staff, actionId);
  if (!action) notFound();
  const state = enforcementState(action);
  const kind = contentType(action.type);
  const account =
    kind === "user" && action.targetUser
      ? await moderationAdmin.account(staff, action.targetId)
      : null;
  const target = action.targetUser
    ? personLabel(action.targetUser)
    : (action.review?.title.title ??
      action.collection?.name ??
      "Unavailable target");
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link
        href={historyPath}
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to enforcement history
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            {actionLabels[action.type]}
          </h1>
          <p className="font-mono text-xs text-foreground-secondary">
            {action.id}
          </p>
        </div>
        <ModerationStatus label={enforcementLabels[state]} status={state} />
      </header>
      <dl className="grid gap-4 rounded-lg border border-border-default p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-foreground-secondary">Target</dt>
          <dd>
            {action.targetUser ? (
              <Link
                href={accountPath(action.targetId)}
                className="hover:underline"
              >
                {target}
              </Link>
            ) : (
              target
            )}
            <span className="block font-mono text-xs text-foreground-secondary">
              {action.targetId}
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-foreground-secondary">Staff member</dt>
          <dd>{personLabel(action.actor, "Former staff member")}</dd>
        </div>
        <div>
          <dt className="text-foreground-secondary">Action date</dt>
          <dd>{dateText(action.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-foreground-secondary">Expiration</dt>
          <dd>{dateText(action.expiresAt)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-foreground-secondary">Reason</dt>
          <dd className="whitespace-pre-wrap break-words">{action.reason}</dd>
        </div>
        {action.userFacingReason && (
          <div className="sm:col-span-2">
            <dt className="text-foreground-secondary">
              Reason visible to the user
            </dt>
            <dd className="whitespace-pre-wrap break-words">
              {action.userFacingReason}
            </dd>
          </div>
        )}
        {action.internalNote && (
          <div className="sm:col-span-2">
            <dt className="text-foreground-secondary">Internal note</dt>
            <dd className="whitespace-pre-wrap break-words">
              {action.internalNote}
            </dd>
          </div>
        )}
        {action.report && (
          <div>
            <dt className="text-foreground-secondary">Related report</dt>
            <dd>
              <Link
                href={`${reportsPath}/${action.report.id}`}
                className="hover:underline"
              >
                {action.report.id}
              </Link>
            </dd>
          </div>
        )}
      </dl>
      {action.revokedAt && (
        <section className="space-y-2 rounded-lg border border-border-default p-4 text-sm">
          <h2 className="font-semibold">Revocation</h2>
          <p>
            {personLabel(action.revokedBy, "Former staff member")} ·{" "}
            {dateText(action.revokedAt)}
          </p>
          <p className="whitespace-pre-wrap break-words text-foreground-secondary">
            {action.revokeReason}
          </p>
        </section>
      )}
      <RevokeControl
        action={action}
        staff={staff}
        canRevoke={
          kind === "user"
            ? Boolean(account?.canEnforce)
            : Boolean(action.review || action.collection)
        }
      />
    </div>
  );
}

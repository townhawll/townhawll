import { PERMISSION } from "@townhawll/auth/permissions";
import { enforcementState } from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { requireCurrentPermission } from "@/lib/current-staff";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ModerationDialog } from "../../_components/command-dialog";
import {
  AccountModeration,
  ActionRows,
  RevokeControl,
} from "../../_components/enforcement";
import { ModerationPagination, ModerationStatus } from "../../_components/list";
import {
  accountPath,
  dateText,
  isId,
  pageNumber,
  param,
  personLabel,
  reportReasonLabels,
  reportsPath,
  reportStatuses,
  reportTargetLabels,
  type Query,
} from "../../ui";

export const metadata = { title: "Report Detail | TownHawll Admin" };

function transitionLabel(changes: unknown) {
  if (!changes || typeof changes !== "object" || !("moderation" in changes))
    return "Status updated";
  const value = changes.moderation;
  if (!value || typeof value !== "object" || !("after" in value))
    return "Status updated";
  const next = Object.entries(reportStatuses).find(
    ([key]) => key === value.after,
  );
  return next?.[1] ?? "Status updated";
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<Query>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    reportsPath,
  );
  const { reportId } = await params;
  if (!isId(reportId)) notFound();
  const report = await moderationAdmin.report(staff, reportId);
  if (!report) notFound();
  const query = await searchParams;
  const responsibleUser =
    report.targetUser?.id ??
    report.review?.userId ??
    report.collection?.ownerId;
  const titleId = report.title?.id ?? report.review?.titleId;
  const scope =
    report.targetType === "REVIEW"
      ? "HIDE_REVIEW"
      : report.targetType === "COLLECTION"
        ? "HIDE_COLLECTION"
        : null;
  const history = scope
    ? await moderationAdmin.listHistory(staff, {
        type: scope,
        targetId: report.targetId,
        pageSize: 20,
      })
    : null;
  const contextualActions = history
    ? history.items.filter((action) => action.targetId === report.targetId)
    : report.actions;
  const hidingAction = contextualActions.find(
    (action) => action.type === scope && enforcementState(action) === "ACTIVE",
  );
  const hidden = Boolean(
    report.review?.moderationHiddenAt || report.collection?.moderationHiddenAt,
  );
  const available =
    report.targetType === "PROFILE"
      ? Boolean(report.targetUser)
      : report.targetType === "REVIEW"
        ? Boolean(report.review)
        : report.targetType === "COLLECTION"
          ? Boolean(report.collection && !report.collection.deletedAt)
          : Boolean(report.title && !report.title.deletedAt);
  const open = report.status === "PENDING" || report.status === "IN_REVIEW";
  const canAct = staff.permissions.has(PERMISSION.MODERATION_ACTION);
  const [related, account, transitions] = await Promise.all([
    moderationAdmin.relatedReports(staff, report.id, {
      page: pageNumber(param(query, "page")),
      pageSize: 8,
    }),
    responsibleUser ? moderationAdmin.account(staff, responsibleUser) : null,
    moderationAdmin.transitions(staff, report.id),
  ]);
  const path = `${reportsPath}/${report.id}`;
  const reporter = report.reporter
    ? personLabel(report.reporter)
    : "Unavailable reporter";
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Link
        href={reportsPath}
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to reports
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            {reportReasonLabels[report.reason]}
          </h1>
          <p className="font-mono text-xs text-foreground-secondary">
            {report.id}
          </p>
        </div>
        <ModerationStatus
          label={reportStatuses[report.status]}
          status={report.status}
        />
      </header>
      {canAct && (
        <div className="flex flex-wrap gap-2">
          {report.status === "PENDING" && (
            <ModerationDialog
              label="Mark as in review"
              description="Move this report into the in-review queue."
              command={{ kind: "transition", reportId, status: "IN_REVIEW" }}
            />
          )}
          {open && (
            <>
              <ModerationDialog
                label="Resolve report"
                description="Record the resolution and close this report."
                command={{ kind: "transition", reportId, status: "RESOLVED" }}
              />
              <ModerationDialog
                label="Dismiss report"
                description="Close this report as dismissed."
                command={{ kind: "transition", reportId, status: "DISMISSED" }}
              />
            </>
          )}
          <ModerationDialog
            label="Add internal note"
            description="Save a note visible to staff with moderation access."
            command={{ kind: "note", reportId }}
          />
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="space-y-3 rounded-lg border border-border-default p-4 text-sm">
          <h2 className="font-semibold">Report details</h2>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-foreground-secondary">Reporter</dt>
              <dd>
                {report.reporter ? (
                  <Link
                    className="hover:underline"
                    href={accountPath(report.reporter.id)}
                  >
                    {reporter}
                  </Link>
                ) : (
                  reporter
                )}
              </dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">Submitted</dt>
              <dd>{dateText(report.createdAt)}</dd>
            </div>
            {report.explanation && (
              <div className="col-span-2">
                <dt className="text-foreground-secondary">Explanation</dt>
                <dd className="whitespace-pre-wrap wrap-anywhere">
                  {report.explanation}
                </dd>
              </div>
            )}
            {report.resolvedAt && (
              <div className="col-span-2">
                <dt className="text-foreground-secondary">Resolution</dt>
                <dd className="whitespace-pre-wrap wrap-anywhere">
                  {report.resolutionNote}
                </dd>
                <dd className="text-xs text-foreground-secondary">
                  {dateText(report.resolvedAt)}
                </dd>
              </div>
            )}
          </dl>
        </section>
        <section className="space-y-3 rounded-lg border border-border-default p-4 text-sm">
          <h2 className="font-semibold capitalize">
            {reportTargetLabels[report.targetType]}
          </h2>
          <p className="font-mono text-xs text-foreground-secondary">
            {report.targetId}
          </p>
          {!available && (
            <p className="text-foreground-secondary">
              The target has been deleted or is unavailable.
            </p>
          )}
          {hidden && (
            <p className="text-foreground-secondary">Hidden by moderation.</p>
          )}
          {report.title && (
            <p>
              {report.title.title} ·{" "}
              {report.title.publicationStatus.toLowerCase()}
            </p>
          )}
          {report.collection && (
            <p>
              {report.collection.name} ·{" "}
              {report.collection.visibility.toLowerCase()}
            </p>
          )}
          {report.review && (
            <p className="max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-surface-1 p-3">
              {report.review.text}
            </p>
          )}
          {report.targetUser && <p>{personLabel(report.targetUser)}</p>}
          <div className="flex flex-wrap gap-3">
            {titleId && staff.permissions.has(PERMISSION.CONTENT_READ) && (
              <Link
                href={`/content/catalogue/${titleId}`}
                className="hover:underline"
              >
                Open catalogue editor
              </Link>
            )}
            {responsibleUser && (
              <Link
                href={accountPath(responsibleUser)}
                className="hover:underline"
              >
                Open account
              </Link>
            )}
          </div>
          {canAct &&
            scope &&
            available &&
            (hidden && hidingAction ? (
              <RevokeControl action={hidingAction} staff={staff} canRevoke />
            ) : (
              !hidden &&
              responsibleUser !== staff.userId && (
                <ModerationDialog
                  label={
                    scope === "HIDE_REVIEW" ? "Hide review" : "Hide collection"
                  }
                  description="Remove the content from public views. Restoration keeps its original privacy and lifecycle settings."
                  command={{
                    kind: "enforce",
                    type: scope,
                    targetId: report.targetId,
                    reportId,
                  }}
                  destructive
                  offerResolution={open}
                />
              )
            ))}
        </section>
      </div>

      {account && (
        <AccountModeration
          account={account}
          staff={staff}
          reportId={reportId}
          canResolve={open}
        />
      )}
      <section className="space-y-3 rounded-lg border border-border-default p-4">
        <h2 className="font-semibold">Target enforcement history</h2>
        <ActionRows actions={contextualActions} />
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-lg border border-border-default p-4">
          <h2 className="font-semibold">Internal notes</h2>
          {report.notes.length ? (
            <ul className="divide-y divide-border-default text-sm">
              {report.notes.map((note) => (
                <li key={note.id} className="space-y-1 py-2">
                  <p className="text-xs text-foreground-secondary">
                    {personLabel(note.author, "Former staff member")} ·{" "}
                    {dateText(note.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap wrap-anywhere">
                    {note.text}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground-secondary">
              No internal notes.
            </p>
          )}
        </section>
        <section className="space-y-3 rounded-lg border border-border-default p-4">
          <h2 className="font-semibold">Report status history</h2>
          {transitions.length ? (
            <ul className="divide-y divide-border-default text-sm">
              {transitions.map((event) => (
                <li key={event.id} className="space-y-1 py-2">
                  <p className="font-medium">
                    {transitionLabel(event.changes)}
                  </p>
                  <p className="text-xs text-foreground-secondary">
                    {personLabel(event.actor)} · {dateText(event.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap wrap-anywhere">
                    {event.reason}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground-secondary">
              No status changes recorded.
            </p>
          )}
        </section>
      </div>
      <section className="space-y-3 rounded-lg border border-border-default p-4">
        <h2 className="font-semibold">Related reports</h2>
        {related?.items.length ? (
          <ul className="divide-y divide-border-default text-sm">
            {related.items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap justify-between gap-2 py-2"
              >
                <Link
                  href={`${reportsPath}/${item.id}`}
                  className="hover:underline"
                >
                  {reportReasonLabels[item.reason]}
                </Link>
                <span className="text-foreground-secondary">
                  {reportStatuses[item.status]} · {dateText(item.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-foreground-secondary">
            No related reports on this page.
          </p>
        )}
        {related && related.total > related.pageSize && (
          <ModerationPagination path={path} query={query} {...related} />
        )}
      </section>
    </div>
  );
}

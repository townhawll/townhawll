import { PERMISSION } from "@townhawll/auth/permissions";
import {
  actionPermission,
  enforcementState,
} from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { Avatar, Badge } from "@townhawll/ui";
import { ArrowLeft, ExternalLink, EyeOff, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireCurrentPermission } from "@/lib/current-staff";
import { CopyIdButton } from "../../_components/copy-id-button";
import { ModerationStatus } from "../../_components/list";
import {
  ReportActivityTabs,
  type TimelineEventItem,
} from "../../_components/report-activity-tabs";
import {
  ReportDecisionControls,
  type DecisionOption,
} from "../../_components/report-decision-controls";
import {
  accountPath,
  actionLabels,
  dateText,
  historyPath,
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

export const metadata: Metadata = { title: "Report Detail | TownHawll Admin" };

function transitionLabel(changes: unknown): string {
  if (!changes || typeof changes !== "object" || !("moderation" in changes)) {
    return "Report status updated";
  }
  const value = changes.moderation;
  if (!value || typeof value !== "object" || !("after" in value)) {
    return "Report status updated";
  }
  const next = Object.entries(reportStatuses).find(
    ([key]) => key === value.after,
  );
  return next ? `Marked as ${next[1].toLowerCase()}` : "Report status updated";
}

function personDisplay(
  person:
    | {
        id: string;
        profile?: {
          avatarUrl?: string | null;
          displayName?: string | null;
          username?: string | null;
        } | null;
      }
    | null
    | undefined,
  fallback = "Unavailable account",
) {
  const displayName =
    person?.profile?.displayName?.trim() ||
    (person?.profile?.username ? `@${person.profile.username}` : fallback);
  const username = person?.profile?.username
    ? `@${person.profile.username}`
    : null;
  const avatarUrl = person?.profile?.avatarUrl ?? null;
  return { displayName, username, avatarUrl };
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
      ? ("HIDE_REVIEW" as const)
      : report.targetType === "COLLECTION"
        ? ("HIDE_COLLECTION" as const)
        : null;

  const [history, related, account, transitions] = await Promise.all([
    scope
      ? moderationAdmin.listHistory(staff, {
          type: scope,
          targetId: report.targetId,
          pageSize: 20,
        })
      : Promise.resolve(null),
    moderationAdmin.relatedReports(staff, report.id, {
      page: pageNumber(param(query, "page")),
      pageSize: 8,
    }),
    responsibleUser ? moderationAdmin.account(staff, responsibleUser) : null,
    moderationAdmin.transitions(staff, report.id),
  ]);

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

  const decisionOptions: DecisionOption[] = [];
  if (canAct) {
    if (open) {
      decisionOptions.push({
        key: "resolve",
        label: "Resolve without enforcement",
        description:
          "Close this report as resolved without issuing a content or account sanction.",
        command: { kind: "transition", reportId, status: "RESOLVED" },
      });
    }
    if (
      scope &&
      available &&
      !hidden &&
      responsibleUser !== staff.userId &&
      staff.permissions.has(actionPermission(scope))
    ) {
      decisionOptions.push({
        key: "hide-content",
        label: scope === "HIDE_REVIEW" ? "Hide review" : "Hide collection",
        description: "Remove the reported content from public views.",
        consequence:
          "Public visitors will no longer see this content until restored.",
        destructive: true,
        offerResolution: open,
        command: {
          kind: "enforce",
          type: scope,
          targetId: report.targetId,
          reportId,
        },
      });
    }
    if (
      scope &&
      available &&
      hidden &&
      hidingAction &&
      staff.permissions.has(actionPermission(scope))
    ) {
      decisionOptions.push({
        key: "restore-content",
        label:
          scope === "HIDE_REVIEW" ? "Restore review" : "Restore collection",
        description:
          "Revoke the active hide action and restore public visibility.",
        command: { kind: "revoke", actionId: hidingAction.id },
      });
    }
    if (account?.canEnforce) {
      if (staff.permissions.has(actionPermission("WARN"))) {
        decisionOptions.push({
          key: "warn-user",
          label: "Issue account warning",
          description: "Record a formal warning on the user's account.",
          offerResolution: open,
          command: {
            kind: "enforce",
            type: "WARN",
            targetId: account.id,
            reportId,
          },
        });
      }
      if (staff.permissions.has(actionPermission("RESTRICT"))) {
        decisionOptions.push({
          key: "restrict-user",
          label: "Temporarily restrict account",
          description:
            "Restrict community actions until the selected UTC expiration.",
          consequence:
            "The user will be blocked from posting reviews, ratings, collections, and reports.",
          destructive: true,
          timed: true,
          offerResolution: open,
          command: {
            kind: "enforce",
            type: "RESTRICT",
            targetId: account.id,
            reportId,
          },
        });
      }
      if (staff.permissions.has(actionPermission("BAN"))) {
        decisionOptions.push(
          {
            key: "temp-ban-user",
            label: "Temporarily ban account",
            description:
              "Suspend sign-in and account access until the selected UTC expiration.",
            consequence:
              "Active sessions will be blocked and the account will remain suspended until expiry.",
            destructive: true,
            timed: true,
            offerResolution: open,
            command: {
              kind: "enforce",
              type: "BAN",
              targetId: account.id,
              reportId,
              temporary: true,
            },
          },
          {
            key: "perm-ban-user",
            label: "Permanently ban account",
            description: "Permanently ban this account from TownHawll.",
            consequence:
              "The user will lose access permanently unless an authorized moderator revokes the ban.",
            destructive: true,
            offerResolution: open,
            command: {
              kind: "enforce",
              type: "BAN",
              targetId: account.id,
              reportId,
              temporary: false,
            },
          },
        );
      }
    }
    if (account) {
      for (const activeAction of account.active) {
        if (staff.permissions.has(actionPermission(activeAction.type))) {
          decisionOptions.push({
            key: `revoke-${activeAction.id}`,
            label: `Revoke ${actionLabels[activeAction.type].toLowerCase()}`,
            description: `Lift the active ${actionLabels[activeAction.type].toLowerCase()} on this account.`,
            command: { kind: "revoke", actionId: activeAction.id },
          });
        }
      }
    }
  }

  const reporterIdentity = personDisplay(
    report.reporter,
    "Unavailable reporter",
  );
  const targetUserIdentity = personDisplay(report.targetUser);
  const reviewAuthorIdentity = personDisplay(report.review?.user);
  const collectionOwnerIdentity = personDisplay(report.collection?.owner);

  const timeline: TimelineEventItem[] = [
    {
      id: `submitted-${report.id}`,
      title: `Report submitted (${reportReasonLabels[report.reason]})`,
      actorLabel: reporterIdentity.displayName,
      dateLabel: dateText(report.createdAt),
      timestampMs: report.createdAt.getTime(),
    },
    ...transitions.map((event) => ({
      id: `transition-${event.id}`,
      title: transitionLabel(event.changes),
      actorLabel: personLabel(event.actor),
      dateLabel: dateText(event.createdAt),
      detail: event.reason,
      timestampMs: event.createdAt.getTime(),
    })),
    ...contextualActions.map((action) => ({
      id: `action-${action.id}`,
      title: actionLabels[action.type],
      actorLabel: "Moderation action",
      dateLabel: dateText(action.createdAt),
      detail: action.reason,
      href: `${historyPath}/${action.id}`,
      timestampMs: action.createdAt.getTime(),
    })),
  ].sort((a, b) => b.timestampMs - a.timestampMs);

  const authorReports =
    account?.reports
      .filter(
        (item) =>
          item.id !== report.id &&
          !(
            item.targetType === report.targetType &&
            item.targetId === report.targetId
          ),
      )
      .map((item) => ({
        id: item.id,
        reasonLabel: reportReasonLabels[item.reason],
        status: item.status,
        statusLabel: reportStatuses[item.status],
        createdAtLabel: dateText(item.createdAt),
      })) ?? [];

  const warningCount =
    account?.actions.filter((action) => action.type === "WARN").length ?? 0;
  const activeRestrictionsCount =
    account?.active.filter((action) => action.type === "RESTRICT").length ?? 0;
  const activeBansCount =
    account?.active.filter((action) => action.type === "BAN").length ?? 0;

  const path = `${reportsPath}/${report.id}`;

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground-secondary">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5">
          <span>Moderation</span>
          <span aria-hidden="true">/</span>
          <Link
            className="hover:text-foreground hover:underline"
            href={reportsPath}
          >
            Reports
          </Link>
          <span aria-hidden="true">/</span>
          <span className="text-foreground">Report details</span>
        </nav>

        <Link
          className="inline-flex items-center gap-1.5 font-medium text-foreground-secondary hover:text-foreground hover:underline"
          href={reportsPath}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          <span>Back to reports</span>
        </Link>
      </div>

      <header className="space-y-2 border-b border-border-subtle pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {reportReasonLabels[report.reason]}
              </h1>
              <Badge variant="neutral">
                {reportTargetLabels[report.targetType]}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-secondary">
              <span>Submitted {dateText(report.createdAt)}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground-muted">
                ID: {report.id}
                <CopyIdButton label="Copy report ID" value={report.id} />
              </span>
            </div>
          </div>

          <ModerationStatus
            label={reportStatuses[report.status]}
            status={report.status}
          />
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(290px,1fr)]">
        <div className="min-w-0 space-y-5">
          <section
            aria-labelledby="reported-content-heading"
            className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                className="text-sm font-semibold text-foreground"
                id="reported-content-heading"
              >
                Reported {reportTargetLabels[report.targetType]}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {hidden ? (
                  <Badge variant="warning">
                    <EyeOff aria-hidden="true" className="mr-1 size-3" />
                    Hidden by moderation
                  </Badge>
                ) : available ? (
                  <Badge variant="neutral">Visible</Badge>
                ) : null}
              </div>
            </div>

            {!available ? (
              <div className="rounded-md border border-border-subtle bg-surface-2/60 p-3 text-sm text-foreground-secondary">
                This target has been deleted or is no longer available.
              </div>
            ) : null}

            {report.review ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      alt=""
                      className="size-8 rounded-full text-xl"
                      fallback={reviewAuthorIdentity.displayName}
                      src={reviewAuthorIdentity.avatarUrl}
                    />
                    <div className="min-w-0 text-xs">
                      <p className="font-medium text-foreground">
                        {reviewAuthorIdentity.displayName}
                      </p>
                      {reviewAuthorIdentity.username ? (
                        <p className="text-foreground-muted">
                          {reviewAuthorIdentity.username}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {report.review.spoiler ? (
                      <Badge variant="warning">Spoiler</Badge>
                    ) : null}
                    {report.review.title ? (
                      <span className="text-xs font-medium text-foreground-secondary">
                        On{" "}
                        <span className="text-foreground">
                          {report.review.title.title}
                        </span>
                      </span>
                    ) : null}
                  </div>
                </div>

                <blockquote className="max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-border-subtle bg-surface-2/60 p-3.5 text-sm leading-relaxed text-foreground">
                  {report.review.text}
                </blockquote>
              </div>
            ) : null}

            {report.collection ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-foreground">
                      {report.collection.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-foreground-secondary">
                      {report.collection._count.items}{" "}
                      {report.collection._count.items === 1
                        ? "title"
                        : "titles"}{" "}
                      · Visibility:{" "}
                      <span className="capitalize">
                        {report.collection.visibility.toLowerCase()}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Avatar
                      alt=""
                      className="size-7 rounded-full text-lg"
                      fallback={collectionOwnerIdentity.displayName}
                      src={collectionOwnerIdentity.avatarUrl}
                    />
                    <div className="text-xs">
                      <p className="font-medium text-foreground">
                        {collectionOwnerIdentity.displayName}
                      </p>
                      {collectionOwnerIdentity.username ? (
                        <p className="text-foreground-muted">
                          {collectionOwnerIdentity.username}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
                {report.collection.description?.trim() ? (
                  <p className="whitespace-pre-wrap wrap-anywhere rounded-md border border-border-subtle bg-surface-2/60 p-3 text-sm text-foreground-secondary">
                    {report.collection.description}
                  </p>
                ) : null}
              </div>
            ) : null}

            {report.targetUser ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar
                    alt=""
                    className="size-11 rounded-full text-2xl"
                    fallback={targetUserIdentity.displayName}
                    src={targetUserIdentity.avatarUrl}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">
                      {targetUserIdentity.displayName}
                    </p>
                    {targetUserIdentity.username ? (
                      <p className="text-xs text-foreground-muted">
                        {targetUserIdentity.username}
                      </p>
                    ) : null}
                  </div>
                  <Badge variant="neutral">
                    {account?.status ?? report.targetUser.status}
                  </Badge>
                </div>
                {report.targetUser.profile?.bio?.trim() ? (
                  <p className="whitespace-pre-wrap wrap-anywhere rounded-md border border-border-subtle bg-surface-2/60 p-3 text-sm text-foreground-secondary">
                    {report.targetUser.profile.bio}
                  </p>
                ) : (
                  <p className="text-xs text-foreground-muted">
                    No biography set.
                  </p>
                )}
              </div>
            ) : null}

            {report.title ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-2/60 p-3">
                <div>
                  <p className="text-base font-semibold text-foreground">
                    {report.title.title}
                  </p>
                  <p className="text-xs capitalize text-foreground-secondary">
                    {report.title.type.toLowerCase()} ·{" "}
                    {report.title.publicationStatus.toLowerCase()}
                  </p>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-4 border-t border-border-subtle pt-3 text-xs">
              {titleId && staff.permissions.has(PERMISSION.CONTENT_READ) ? (
                <Link
                  className="inline-flex items-center gap-1 font-medium text-foreground-secondary hover:text-foreground hover:underline"
                  href={`/content/catalogue/${titleId}`}
                >
                  <span>Open catalogue editor</span>
                  <ExternalLink aria-hidden="true" className="size-3" />
                </Link>
              ) : null}
              {responsibleUser ? (
                <Link
                  className="inline-flex items-center gap-1 font-medium text-foreground-secondary hover:text-foreground hover:underline"
                  href={accountPath(responsibleUser)}
                >
                  <span>View admin account</span>
                  <ExternalLink aria-hidden="true" className="size-3" />
                </Link>
              ) : null}
            </div>
          </section>

          <section
            aria-labelledby="report-info-heading"
            className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4 text-sm"
          >
            <h2
              className="text-sm font-semibold text-foreground"
              id="report-info-heading"
            >
              Report Information
            </h2>

            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-foreground-muted">
                  Reporter
                </dt>
                <dd className="mt-1 flex items-center gap-2">
                  <Avatar
                    alt=""
                    className="size-7 rounded-full text-lg"
                    fallback={reporterIdentity.displayName}
                    src={reporterIdentity.avatarUrl}
                  />
                  <div className="min-w-0 text-xs">
                    {report.reporter ? (
                      <Link
                        className="font-medium text-foreground hover:underline"
                        href={accountPath(report.reporter.id)}
                      >
                        {reporterIdentity.displayName}
                      </Link>
                    ) : (
                      <span className="font-medium text-foreground">
                        {reporterIdentity.displayName}
                      </span>
                    )}
                    {reporterIdentity.username ? (
                      <p className="text-foreground-muted">
                        {reporterIdentity.username}
                      </p>
                    ) : null}
                  </div>
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-foreground-muted">
                  Submitted
                </dt>
                <dd className="mt-1 text-xs font-medium text-foreground">
                  {dateText(report.createdAt)}
                </dd>
              </div>

              {report.explanation?.trim() ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-medium text-foreground-muted">
                    Reporter explanation
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap wrap-anywhere rounded-md border border-border-subtle bg-surface-2/60 p-3 text-sm text-foreground">
                    {report.explanation}
                  </dd>
                </div>
              ) : null}

              {report.resolvedAt ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-medium text-foreground-muted">
                    Resolution ({dateText(report.resolvedAt)})
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap wrap-anywhere text-sm text-foreground">
                    {report.resolutionNote || "No resolution note provided."}
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>

          <ReportActivityTabs
            activity={timeline}
            authorReports={authorReports}
            canAct={canAct}
            notes={report.notes.map((note) => ({
              id: note.id,
              authorLabel: personLabel(note.author, "Former staff member"),
              createdAtLabel: dateText(note.createdAt),
              text: note.text,
            }))}
            pagination={
              related
                ? {
                    page: related.page,
                    pageSize: related.pageSize,
                    path,
                    query,
                    total: related.total,
                  }
                : undefined
            }
            relatedReports={(related?.items ?? []).map((item) => ({
              id: item.id,
              reasonLabel: reportReasonLabels[item.reason],
              status: item.status,
              statusLabel: reportStatuses[item.status],
              createdAtLabel: dateText(item.createdAt),
            }))}
            reportId={report.id}
          />
        </div>

        <aside className="min-w-0 space-y-5">
          <section
            aria-labelledby="moderation-decision-heading"
            className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
          >
            <div>
              <h2
                className="text-sm font-semibold text-foreground"
                id="moderation-decision-heading"
              >
                Moderation Decision
              </h2>
              <p className="mt-0.5 text-xs text-foreground-muted">
                Review evidence and apply an appropriate action.
              </p>
            </div>

            <ReportDecisionControls
              canAct={canAct}
              canDismiss={open}
              canMarkInReview={report.status === "PENDING"}
              options={decisionOptions}
              reportId={report.id}
            />
          </section>

          {account ? (
            <section
              aria-labelledby="account-summary-heading"
              className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    aria-hidden="true"
                    className="size-4 text-foreground-muted"
                  />
                  <h2
                    className="text-sm font-semibold text-foreground"
                    id="account-summary-heading"
                  >
                    Reported Account
                  </h2>
                </div>
                <ModerationStatus
                  label={account.status}
                  status={account.status}
                />
              </div>

              <div className="flex items-center gap-3">
                <Avatar
                  alt=""
                  className="size-10 rounded-full text-xl"
                  fallback={personLabel(
                    { id: account.id, profile: account.profile },
                    "Account",
                  )}
                  src={account.profile?.avatarUrl ?? null}
                />
                <div className="min-w-0 text-xs">
                  <p className="truncate font-semibold text-foreground">
                    {account.profile?.displayName?.trim() ||
                      personLabel({ id: account.id, profile: account.profile })}
                  </p>
                  {account.profile?.username ? (
                    <p className="truncate text-foreground-muted">
                      @{account.profile.username}
                    </p>
                  ) : null}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md border border-border-subtle bg-surface-2/60 p-2.5">
                  <dt className="text-foreground-muted">Warnings</dt>
                  <dd className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {warningCount}
                  </dd>
                </div>
                <div className="rounded-md border border-border-subtle bg-surface-2/60 p-2.5">
                  <dt className="text-foreground-muted">Active restrictions</dt>
                  <dd className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {activeRestrictionsCount}
                  </dd>
                </div>
                <div className="rounded-md border border-border-subtle bg-surface-2/60 p-2.5">
                  <dt className="text-foreground-muted">Active bans</dt>
                  <dd className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {activeBansCount}
                  </dd>
                </div>
                <div className="rounded-md border border-border-subtle bg-surface-2/60 p-2.5">
                  <dt className="text-foreground-muted">Total reports</dt>
                  <dd className="mt-0.5 text-base font-semibold text-foreground tabular-nums">
                    {account.reportsCount}
                  </dd>
                </div>
              </dl>

              <Link
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground-secondary hover:text-foreground hover:underline"
                href={accountPath(account.id)}
              >
                <span>Open full account details</span>
                <ExternalLink aria-hidden="true" className="size-3" />
              </Link>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

"use client";

import { cn } from "@townhawll/ui";
import Link from "next/link";
import { useState } from "react";

import { ModerationDialog } from "./command-dialog";
import { ModerationPagination, ModerationStatus } from "./list";
import type { Query } from "../ui";

export interface TimelineEventItem {
  actorLabel: string;
  dateLabel: string;
  detail?: string | null;
  href?: string;
  id: string;
  timestampMs: number;
  title: string;
}

export interface RelatedReportRow {
  createdAtLabel: string;
  id: string;
  reasonLabel: string;
  status: string;
  statusLabel: string;
}

export interface InternalNoteRow {
  authorLabel: string;
  createdAtLabel: string;
  id: string;
  text: string;
}

export function ReportActivityTabs({
  activity,
  authorReports,
  canAct,
  notes,
  pagination,
  relatedReports,
  reportId,
}: {
  activity: readonly TimelineEventItem[];
  authorReports: readonly RelatedReportRow[];
  canAct: boolean;
  notes: readonly InternalNoteRow[];
  pagination?:
    | {
        page: number;
        pageSize: number;
        path: string;
        query: Query;
        total: number;
      }
    | undefined;
  relatedReports: readonly RelatedReportRow[];
  reportId: string;
}) {
  const [tab, setTab] = useState<"activity" | "related" | "notes">("activity");

  const tabs = [
    { id: "activity", label: "Activity", count: activity.length },
    {
      id: "related",
      label: "Related Reports",
      count:
        (pagination?.total ?? relatedReports.length) + authorReports.length,
    },
    { id: "notes", label: "Internal Notes", count: notes.length },
  ] as const;

  return (
    <section
      aria-labelledby="report-activity-heading"
      className="rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
        <h2
          className="text-sm font-semibold text-foreground"
          id="report-activity-heading"
        >
          Activity & History
        </h2>

        <div
          aria-label="Report history sections"
          className="inline-flex flex-wrap gap-1 rounded-md border border-border-subtle bg-surface-2 p-0.5"
          role="tablist"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                aria-selected={active}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-accent-muted text-foreground ring-1 ring-inset ring-accent/25"
                    : "text-foreground-secondary hover:text-foreground",
                )}
                key={item.id}
                onClick={() => setTab(item.id)}
                role="tab"
                type="button"
              >
                <span>{item.label}</span>
                <span className="text-[11px] text-foreground-muted tabular-nums">
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === "activity" ? (
        <div className="pt-3">
          {activity.length === 0 ? (
            <p className="text-sm text-foreground-secondary">
              No activity recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle text-sm">
              {activity.map((event) => (
                <li className="py-2.5" key={event.id}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    {event.href ? (
                      <Link
                        className="font-medium text-foreground hover:underline"
                        href={event.href}
                      >
                        {event.title}
                      </Link>
                    ) : (
                      <p className="font-medium text-foreground">
                        {event.title}
                      </p>
                    )}
                    <span className="text-xs text-foreground-muted">
                      {event.dateLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-foreground-secondary">
                    {event.actorLabel}
                  </p>
                  {event.detail ? (
                    <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-xs text-foreground-secondary">
                      {event.detail}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {tab === "related" ? (
        <div className="space-y-4 pt-3 text-sm">
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
              Same Target
            </h3>
            {relatedReports.length === 0 ? (
              <p className="text-xs text-foreground-secondary">
                No other reports against this target.
              </p>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {relatedReports.map((item) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                    key={item.id}
                  >
                    <Link
                      className="font-medium text-foreground hover:underline"
                      href={`/moderation/reports/${item.id}`}
                    >
                      {item.reasonLabel}
                    </Link>
                    <div className="flex items-center gap-2 text-xs text-foreground-secondary">
                      <ModerationStatus
                        label={item.statusLabel}
                        status={item.status}
                      />
                      <span>{item.createdAtLabel}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {pagination && pagination.total > pagination.pageSize ? (
              <div className="mt-3">
                <ModerationPagination
                  page={pagination.page}
                  pageSize={pagination.pageSize}
                  path={pagination.path}
                  query={pagination.query}
                  total={pagination.total}
                />
              </div>
            ) : null}
          </div>

          {authorReports.length > 0 ? (
            <div className="border-t border-border-subtle pt-3">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                Other Reports Against Author
              </h3>
              <ul className="divide-y divide-border-subtle">
                {authorReports.map((item) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                    key={item.id}
                  >
                    <Link
                      className="font-medium text-foreground hover:underline"
                      href={`/moderation/reports/${item.id}`}
                    >
                      {item.reasonLabel}
                    </Link>
                    <div className="flex items-center gap-2 text-xs text-foreground-secondary">
                      <ModerationStatus
                        label={item.statusLabel}
                        status={item.status}
                      />
                      <span>{item.createdAtLabel}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "notes" ? (
        <div className="space-y-3 pt-3">
          {canAct ? (
            <div className="flex justify-end">
              <ModerationDialog
                command={{ kind: "note", reportId }}
                description="Save a note visible only to staff with moderation access."
                label="Add Note"
              />
            </div>
          ) : null}

          {notes.length === 0 ? (
            <p className="text-sm text-foreground-secondary">
              No internal notes recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle text-sm">
              {notes.map((note) => (
                <li className="space-y-1 py-2.5" key={note.id}>
                  <p className="text-xs text-foreground-secondary">
                    <span className="font-medium text-foreground">
                      {note.authorLabel}
                    </span>{" "}
                    · {note.createdAtLabel}
                  </p>
                  <p className="whitespace-pre-wrap wrap-anywhere text-foreground">
                    {note.text}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

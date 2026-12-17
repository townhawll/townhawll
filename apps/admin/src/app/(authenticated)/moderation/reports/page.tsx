import { PERMISSION } from "@townhawll/auth/permissions";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { Button, Input } from "@townhawll/ui";
import Form from "next/form";
import Link from "next/link";

import { FilterSelect } from "@/components/filter-select";
import { requireCurrentPermission } from "@/lib/current-staff";
import {
  ModerationPagination,
  ModerationStatus,
  ModerationTable,
} from "../_components/list";
import {
  dateBoundary,
  dateText,
  option,
  options,
  pageNumber,
  param,
  personLabel,
  reportReasonLabels,
  reportsPath,
  reportStatuses,
  reportTargetLabels,
  type Query,
} from "../ui";

export const metadata = { title: "Reports | TownHawll Admin" };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    reportsPath,
  );
  const query = await searchParams;
  const statusChoice = param(query, "status") || "PENDING";
  const from = dateBoundary(param(query, "from"));
  const through = dateBoundary(param(query, "through"), true);
  const invalidRange = Boolean(from && through && from >= through);
  const text = param(query, "q").trim().slice(0, 150);
  const target = option(param(query, "target"), reportTargetLabels);
  const reason = option(param(query, "reason"), reportReasonLabels);
  const status = option(statusChoice, reportStatuses);
  const sort = param(query, "sort") === "oldest" ? "oldest" : "newest";
  const result = invalidRange
    ? null
    : await moderationAdmin.listReports(staff, {
        query: text,
        sort,
        status,
        targetType: target,
        reason,
        createdFrom: from,
        createdBefore: through,
        page: pageNumber(param(query, "page")),
      });
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
      </header>
      <Form
        action={reportsPath}
        key={JSON.stringify(query)}
        className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <label className="grid gap-1.5 text-sm">
          Search
          <Input
            name="q"
            type="search"
            placeholder="Target, reporter or report ID"
            maxLength={150}
            defaultValue={text}
          />
        </label>
        <FilterSelect
          name="target"
          label="Target type"
          defaultValue={target}
          options={options(reportTargetLabels, "All target types")}
        />
        <FilterSelect
          name="reason"
          label="Reason"
          defaultValue={reason}
          options={options(reportReasonLabels, "All reasons")}
        />
        <FilterSelect
          name="status"
          label="Status"
          defaultValue={statusChoice}
          options={[
            { value: "all", label: "All statuses" },
            ...options(reportStatuses, "").slice(1),
          ]}
        />
        <label className="grid gap-1.5 text-sm">
          From (UTC)
          <Input name="from" type="date" defaultValue={param(query, "from")} />
        </label>
        <label className="grid gap-1.5 text-sm">
          Through (UTC)
          <Input
            name="through"
            type="date"
            defaultValue={param(query, "through")}
          />
        </label>
        <FilterSelect
          name="sort"
          label="Sort"
          defaultValue={sort}
          options={[
            { value: "newest", label: "Newest first" },
            { value: "oldest", label: "Oldest first" },
          ]}
        />
        <div className="flex items-center gap-3">
          <Button type="submit">Apply filters</Button>
          <Link
            href={reportsPath}
            className="text-sm text-foreground-secondary hover:underline"
          >
            Clear
          </Link>
        </div>
      </Form>
      {invalidRange && (
        <p role="alert" className="text-sm text-danger">
          The end date must be on or after the start date.
        </p>
      )}
      {result && (
        <>
          <ModerationTable
            headings={[
              "Target",
              "Reason",
              "Reporter",
              "Status",
              "Related",
              "Submitted",
            ]}
            {...(!result.items.length && {
              empty: "No reports match these filters.",
            })}
          >
            {result.items.map((report) => (
              <tr key={report.id} className="hover:bg-surface-1">
                <th scope="row" className="px-4 py-3 font-medium">
                  <Link
                    href={`${reportsPath}/${report.id}`}
                    className="block max-w-52 truncate hover:underline"
                  >
                    {report.targetUser
                      ? personLabel(report.targetUser)
                      : (report.title?.title ??
                        report.collection?.name ??
                        report.review?.text ??
                        "Unavailable target")}
                  </Link>
                  <span className="capitalize text-xs font-normal text-foreground-secondary">
                    {reportTargetLabels[report.targetType]}
                  </span>
                </th>
                <td className="px-4 py-3">
                  {reportReasonLabels[report.reason]}
                </td>
                <td className="px-4 py-3">{personLabel(report.reporter)}</td>
                <td className="px-4 py-3">
                  <ModerationStatus
                    label={reportStatuses[report.status]}
                    status={report.status}
                  />
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {report.relatedCount}
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-foreground-secondary">
                  {dateText(report.createdAt)}
                </td>
              </tr>
            ))}
          </ModerationTable>
          <ModerationPagination path={reportsPath} query={query} {...result} />
        </>
      )}
    </div>
  );
}

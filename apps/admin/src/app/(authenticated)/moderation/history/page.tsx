import { PERMISSION } from "@townhawll/auth/permissions";
import { contentType, enforcementState } from "@townhawll/content/moderation";
import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { Button, Input } from "@townhawll/ui";
import Link from "next/link";

import { FilterSelect } from "@/components/filter-select";
import { requireCurrentPermission } from "@/lib/current-staff";
import {
  ModerationPagination,
  ModerationStatus,
  ModerationTable,
} from "../_components/list";
import {
  actionLabels,
  dateBoundary,
  dateText,
  enforcementLabels,
  enforcementTargets,
  historyPath,
  option,
  options,
  pageNumber,
  param,
  personLabel,
  type Query,
} from "../ui";

export const metadata = { title: "Enforcement History | TownHawll Admin" };

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.MODERATION_READ,
    historyPath,
  );
  const query = await searchParams;
  const text = param(query, "q").trim().slice(0, 150);
  const actor = param(query, "actor").trim().slice(0, 150);
  const type = option(param(query, "type"), actionLabels);
  const target = option(param(query, "target"), enforcementTargets);
  const state = option(param(query, "state"), enforcementLabels);
  const createdFrom = dateBoundary(param(query, "from"));
  const createdBefore = dateBoundary(param(query, "through"), true);
  const invalidRange = Boolean(
    createdFrom && createdBefore && createdFrom >= createdBefore,
  );
  const result = invalidRange
    ? null
    : await moderationAdmin.listHistory(staff, {
        query: text,
        actor,
        ...(type && { type }),
        ...(target && { target }),
        ...(state && { state }),
        createdFrom,
        createdBefore,
        page: pageNumber(param(query, "page")),
      });
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          Enforcement History
        </h1>
      </header>
      <form
        action={historyPath}
        className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <label className="grid gap-1.5 text-sm">
          Search
          <Input
            name="q"
            type="search"
            placeholder="Target, reason or action ID"
            defaultValue={text}
            maxLength={150}
          />
        </label>
        <FilterSelect
          name="type"
          label="Action type"
          defaultValue={type}
          options={options(actionLabels, "All actions")}
        />
        <FilterSelect
          name="target"
          label="Target type"
          defaultValue={target}
          options={options(enforcementTargets, "All target types")}
        />
        <FilterSelect
          name="state"
          label="Status"
          defaultValue={state}
          options={options(enforcementLabels, "All statuses")}
        />
        <label className="grid gap-1.5 text-sm">
          Staff member
          <Input
            name="actor"
            placeholder="Name, username or ID"
            defaultValue={actor}
            maxLength={150}
          />
        </label>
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
        <div className="flex items-center gap-3">
          <Button type="submit">Apply filters</Button>
          <Link
            href={historyPath}
            className="text-sm text-foreground-secondary hover:underline"
          >
            Clear
          </Link>
        </div>
      </form>
      {invalidRange && (
        <p role="alert" className="text-sm text-danger">
          The end date must be on or after the start date.
        </p>
      )}
      {result && (
        <>
          <ModerationTable
            headings={[
              "Action",
              "Target",
              "Staff member",
              "Reason",
              "Action date",
              "Expires",
              "Status",
            ]}
            {...(!result.items.length && {
              empty: "No enforcement actions match these filters.",
            })}
          >
            {result.items.map((action) => {
              const status = enforcementState(action);
              return (
                <tr key={action.id} className="hover:bg-surface-1">
                  <th scope="row" className="px-4 py-3 font-medium">
                    <Link
                      href={`${historyPath}/${action.id}`}
                      className="hover:underline"
                    >
                      {actionLabels[action.type]}
                    </Link>
                  </th>
                  <td className="px-4 py-3">
                    {action.targetUser
                      ? personLabel(action.targetUser)
                      : (action.review?.title.title ??
                        action.collection?.name ??
                        action.targetId)}
                    <span className="block text-xs text-foreground-secondary">
                      {enforcementTargets[contentType(action.type)]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {personLabel(action.actor, "Former staff member")}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className="block max-w-48 truncate"
                      title={action.reason}
                    >
                      {action.reason}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-foreground-secondary">
                    {dateText(action.createdAt)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-foreground-secondary">
                    {dateText(action.expiresAt)}
                  </td>
                  <td className="px-4 py-3">
                    <ModerationStatus
                      label={enforcementLabels[status]}
                      status={status}
                    />
                  </td>
                </tr>
              );
            })}
          </ModerationTable>
          <ModerationPagination path={historyPath} query={query} {...result} />
        </>
      )}
    </div>
  );
}

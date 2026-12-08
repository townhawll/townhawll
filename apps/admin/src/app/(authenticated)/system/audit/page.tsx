import Link from "next/link";
import { auditResults, listActivity } from "@townhawll/audit/activity";
import { PERMISSION } from "@townhawll/auth/permissions";
import { Badge, Button, Input } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";

const path = "/system/audit";
export const metadata = { title: "Activity & audit | TownHawll Admin" };

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.AUDIT_READ, path);
  const { events, filters, page, pages, total } = await listActivity(
    staff,
    await searchParams,
  );

  function pageHref(next: number) {
    const params = new URLSearchParams({
      page: String(next),
      sort: filters.sort,
    });
    if (filters.q) params.set("q", filters.q);
    if (filters.result) params.set("result", filters.result);
    if (filters.targetType) params.set("targetType", filters.targetType);
    return `${path}?${params}`;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Activity &amp; audit
        </h1>
        <p className="mt-1 text-sm text-foreground-secondary">
          Review recorded staff actions and their outcomes.
        </p>
      </div>
      <form className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="grid gap-1.5 text-sm sm:col-span-2">
          Search activity
          <Input
            name="q"
            type="search"
            maxLength={128}
            defaultValue={filters.q}
            placeholder="Action, staff name or reference ID"
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Entity type
          <Input
            name="targetType"
            maxLength={100}
            defaultValue={filters.targetType}
            placeholder="All entity types"
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Outcome
          <select
            name="result"
            defaultValue={filters.result ?? ""}
            className="h-9 rounded-md border border-border-default bg-surface-1 px-2"
          >
            <option value="">All outcomes</option>
            {auditResults.map((value) => (
              <option key={value} value={value}>
                {value[0]}
                {value.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          Sort by
          <select
            name="sort"
            defaultValue={filters.sort}
            className="h-9 rounded-md border border-border-default bg-surface-1 px-2"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        <div className="flex items-center gap-3">
          <Button type="submit">Apply filters</Button>
          <Link
            href={path}
            className="text-sm text-foreground-secondary hover:underline"
          >
            Clear
          </Link>
        </div>
      </form>
      {events.length === 0 ? (
        <p className="rounded-lg border border-border-default px-4 py-12 text-center text-sm text-foreground-secondary">
          No audit events match these filters.
        </p>
      ) : (
        <div className="overflow-auto rounded-lg border border-border-default">
          <table className="w-full min-w-[42rem] text-left text-sm">
            <thead className="border-b border-border-default bg-surface-1 text-foreground-secondary">
              <tr>
                {[
                  "Action",
                  "Staff member",
                  "Entity",
                  "Outcome",
                  "Time (UTC)",
                ].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="px-4 py-3 font-medium"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {events.map((event) => (
                <tr key={event.id} className="hover:bg-surface-1">
                  <th scope="row" className="px-4 py-3 font-medium">
                    <Link
                      href={`${path}/${event.id}`}
                      className="hover:underline"
                    >
                      {event.action}
                    </Link>
                  </th>
                  <td className="px-4 py-3">
                    {event.actor.name ?? event.actorId}
                  </td>
                  <td className="px-4 py-3">{event.targetType}</td>
                  <td className="px-4 py-3">
                    <Badge className="capitalize">
                      {event.result.toLowerCase()}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-foreground-secondary">
                    <time dateTime={event.createdAt.toISOString()}>
                      {event.createdAt
                        .toISOString()
                        .slice(0, 16)
                        .replace("T", " ")}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav
        aria-label="Audit pages"
        className="flex flex-wrap justify-between gap-3 text-sm"
      >
        <p className="text-foreground-secondary">
          {total} {total === 1 ? "event" : "events"} · Page {page} of {pages}
        </p>
        <div className="flex gap-4">
          {page > 1 && (
            <Link href={pageHref(page - 1)} className="hover:underline">
              Previous
            </Link>
          )}
          {page < pages && (
            <Link href={pageHref(page + 1)} className="hover:underline">
              Next
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}

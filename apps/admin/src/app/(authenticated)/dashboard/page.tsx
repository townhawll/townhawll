import Link from "next/link";
import { listActivity } from "@townhawll/audit/activity";
import { PERMISSION } from "@townhawll/auth/permissions";
import { catalogueAdmin } from "@townhawll/content/catalogue-admin";
import { catalogueOperationsSummary } from "@townhawll/content/catalogue-operations";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { Badge } from "@townhawll/ui";
import type { Metadata } from "next";

import { getVisibleAdminNavigation } from "@/lib/admin-navigation";
import { requireCurrentStaff } from "@/lib/current-staff";
import { getStaffRoleLabel } from "@/lib/staff-display";

export const metadata: Metadata = { title: "Dashboard | TownHawll Admin" };
const logger = createLogger("admin.dashboard");
const types = [
  ["MOVIE", "Movies"],
  ["SERIES", "Series"],
  ["GAME", "Games"],
] as const;
const statuses = [
  ["DRAFT", "Draft"],
  ["PUBLISHED", "Published"],
  ["HIDDEN", "Hidden"],
  ["ARCHIVED", "Archived"],
] as const;
const panel =
  "min-w-0 space-y-3 rounded-lg border border-border-default bg-surface-1 p-4";
const muted = "text-sm text-foreground-secondary";

export default async function DashboardPage() {
  const staff = await requireCurrentStaff();
  const links = getVisibleAdminNavigation(staff.permissions).filter(
    ({ href }) => href !== "/dashboard",
  );
  const [titles, activity, operations] = await Promise.allSettled([
    staff.permissions.has(PERMISSION.CONTENT_READ)
      ? catalogueAdmin.counts(staff)
      : null,
    staff.permissions.has(PERMISSION.AUDIT_READ)
      ? listActivity(staff, {}, "recent")
      : null,
    staff.permissions.has(PERMISSION.OPERATIONS_READ)
      ? catalogueOperationsSummary(staff)
      : null,
  ]);

  for (const [section, result] of [
    ["catalogue", titles],
    ["activity", activity],
    ["operations", operations],
  ] as const) {
    if (result.status === "rejected") {
      logger.error(
        {
          event: "dashboard.summary_failed",
          section,
          errorType: serializeSafeError(result.reason).type,
        },
        "Dashboard summary unavailable.",
      );
    }
  }

  const ops = operations.status === "fulfilled" ? operations.value : null;
  const paused = ops?.switches.filter(
    ({ paused, environmentEnabled }) => paused || !environmentEnabled,
  );

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          Welcome, {staff.name?.trim() || staff.email}
        </h1>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {staff.roles.map((role) => (
            <Badge key={role}>{getStaffRoleLabel(role)}</Badge>
          ))}
        </div>
      </header>
      {links.length > 0 && (
        <nav aria-label="Quick access" className="flex flex-wrap gap-2">
          {links.map(({ href, icon: Icon, label }) => (
            <Link
              key={href}
              href={href}
              className="inline-flex items-center gap-2 rounded-md border border-border-default px-3 py-2 text-sm hover:bg-surface-2"
            >
              <Icon aria-hidden className="size-4" />
              {label}
            </Link>
          ))}
        </nav>
      )}
      {(titles.status === "rejected" || titles.value !== null) && (
        <section aria-labelledby="dashboard-catalogue" className={panel}>
          <h2 id="dashboard-catalogue" className="font-semibold">
            Catalogue
          </h2>
          {titles.status === "rejected" ? (
            <p className={muted}>
              Catalogue counts are temporarily unavailable.
            </p>
          ) : (
            <div className="overflow-auto">
              <table className="w-full min-w-[27rem] text-left text-sm">
                <thead className="border-b border-border-default text-foreground-secondary">
                  <tr>
                    <th scope="col" className="pb-2 font-medium">
                      Type
                    </th>
                    {statuses.map(([status, label]) => (
                      <th
                        key={status}
                        scope="col"
                        className="px-2 pb-2 text-right font-medium"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {types.map(([type, label]) => (
                    <tr key={type}>
                      <th className="py-2 font-medium" scope="row">
                        <Link
                          href={`/content/catalogue?type=${type}`}
                          className="hover:underline"
                        >
                          {label}
                        </Link>
                      </th>
                      {statuses.map(([status, statusLabel]) => {
                        const count =
                          titles.value?.find(
                            (entry) =>
                              entry.type === type &&
                              entry.publicationStatus === status,
                          )?.count ?? 0;
                        return (
                          <td
                            key={status}
                            className="px-2 py-2 text-right tabular-nums"
                          >
                            {count ? (
                              <Link
                                href={`/content/catalogue?type=${type}&status=${status}`}
                                aria-label={`${count} ${statusLabel.toLowerCase()} ${label.toLowerCase()}`}
                                className="hover:underline"
                              >
                                {count}
                              </Link>
                            ) : (
                              0
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {(activity.status === "rejected" || activity.value !== null) && (
          <section aria-labelledby="dashboard-activity" className={panel}>
            <div className="flex items-center justify-between gap-2">
              <h2 id="dashboard-activity" className="font-semibold">
                Recent activity
              </h2>
              <Link href="/system/audit" className={`${muted} hover:underline`}>
                View audit log
              </Link>
            </div>
            {activity.status === "rejected" ? (
              <p className={muted}>
                Recent activity is temporarily unavailable.
              </p>
            ) : activity.value?.events.length ? (
              <ul className="divide-y divide-border-default">
                {activity.value.events.map((event) => (
                  <li
                    key={event.id}
                    className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/system/audit/${event.id}`}
                        className="break-all font-medium hover:underline"
                      >
                        {event.action}
                      </Link>
                      <p className="mt-0.5 text-xs text-foreground-secondary">
                        {event.actor.name ?? event.actorId} ·{" "}
                        {event.createdAt
                          .toISOString()
                          .slice(0, 16)
                          .replace("T", " ")}{" "}
                        UTC
                      </p>
                    </div>
                    <Badge className="capitalize">
                      {event.result.toLowerCase()}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={muted}>No audit events yet.</p>
            )}
          </section>
        )}
        {(operations.status === "rejected" || ops) && (
          <section aria-labelledby="dashboard-operations" className={panel}>
            <div className="flex items-center justify-between gap-2">
              <h2 id="dashboard-operations" className="font-semibold">
                Catalogue operations
              </h2>
              <Link
                href="/operations/jobs"
                className={`${muted} hover:underline`}
              >
                View operations
              </Link>
            </div>
            {operations.status === "rejected" ? (
              <p className={muted}>
                Operation counts are temporarily unavailable.
              </p>
            ) : (
              ops && (
                <>
                  <dl className="grid grid-cols-2 gap-3">
                    {[
                      [
                        "Pending media",
                        ops.pendingMedia,
                        "/operations/jobs?status=pending",
                      ],
                      [
                        "Processing media",
                        ops.processingMedia,
                        "/operations/jobs?status=running",
                      ],
                      [
                        "Media failures",
                        ops.failedMedia,
                        "/operations/jobs?status=failed",
                      ],
                      [
                        "Failed submissions in 24h",
                        ops.failedSubmissions,
                        "/operations/jobs?view=imports",
                      ],
                    ].map(([label, value, href]) => (
                      <div
                        key={label}
                        className="rounded-md border border-border-default p-2.5"
                      >
                        <dt className="text-xs text-foreground-secondary">
                          <Link href={String(href)} className="hover:underline">
                            {label}
                          </Link>
                        </dt>
                        <dd className="mt-1 font-semibold tabular-nums">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {(ops.dispatchDue > 0 ||
                    ops.deliveryExhausted > 0 ||
                    ops.interrupted > 0 ||
                    !!paused?.length ||
                    !!ops.imports.PENDING ||
                    !!ops.imports.FAILED) && (
                    <ul className="space-y-1 border-t border-border-default pt-3 text-sm text-foreground-secondary">
                      {ops.dispatchDue > 0 && (
                        <li>{ops.dispatchDue} operations due for dispatch.</li>
                      )}
                      {ops.deliveryExhausted > 0 && (
                        <li>
                          {ops.deliveryExhausted} operations exhausted delivery
                          retries.
                        </li>
                      )}
                      {ops.interrupted > 0 && (
                        <li>
                          {ops.interrupted} operations have expired claims.
                        </li>
                      )}
                      {!!ops.imports.PENDING && (
                        <li>
                          {ops.imports.PENDING} pending import operations.
                        </li>
                      )}
                      {!!ops.imports.FAILED && (
                        <li>{ops.imports.FAILED} failed import operations.</li>
                      )}
                      {paused?.map(({ key, paused: local }) => (
                        <li key={key} className="capitalize">
                          {key.toLowerCase()}{" "}
                          {local
                            ? "paused"
                            : "disabled in the admin environment"}
                          .
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )
            )}
          </section>
        )}
      </div>
    </div>
  );
}

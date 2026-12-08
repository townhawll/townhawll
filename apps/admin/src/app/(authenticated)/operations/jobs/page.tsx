import Link from "next/link";
import { PERMISSION } from "@townhawll/auth/permissions";
import {
  catalogueOperationsSummary,
  catalogueProcessorHealth,
  listCatalogueOperations,
} from "@townhawll/content/catalogue-operations";
import { Badge, Button } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";
import { retryMedia } from "./actions";

const path = "/operations/jobs";
export const metadata = { title: "Catalogue operations | TownHawll Admin" };
const notices: Record<string, string> = {
  retried:
    "Retry requested. Dispatch recovery will pick up the saved operation.",
  paused: "Media ingestion is paused.",
  unavailable: "The operation changed or is ineligible for retry.",
  invalid: "Confirm the retry request and try again.",
  error: "The retry could not be saved. Try again.",
};
const date = (value: Date) =>
  value.toISOString().slice(0, 16).replace("T", " ");
const tab =
  "rounded-md border border-border-default px-3 py-2 text-sm hover:bg-surface-2";

export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.OPERATIONS_READ,
    path,
  );
  const params = await searchParams;
  const [result, summary, health] = await Promise.all([
    listCatalogueOperations(staff, params),
    catalogueOperationsSummary(staff),
    catalogueProcessorHealth(),
  ]);
  const canRetry = staff.permissions.has(PERMISSION.OPERATIONS_RETRY_JOB);
  const canReadCatalogue = staff.permissions.has(PERMISSION.CONTENT_READ);
  const notice =
    typeof params.notice === "string" && Object.hasOwn(notices, params.notice)
      ? notices[params.notice]
      : undefined;
  const pageHref = (page: number) =>
    `${path}?${new URLSearchParams({ view: result.view, ...(result.filters.status && { status: result.filters.status }), page: String(page) })}`;
  const metrics = [
    ["Dispatch due", summary.dispatchDue],
    ["Delivery retries exhausted", summary.deliveryExhausted],
    ["Expired claims", summary.interrupted],
    ["Processor HTTP", health],
  ] as const;
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          Catalogue operations
        </h1>
        {staff.permissions.has(PERMISSION.SYSTEM_MANAGE_KILL_SWITCHES) && (
          <Link href="/system/kill-switches" className={tab}>
            Media controls
          </Link>
        )}
      </header>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-border-default bg-surface-1 p-3 text-sm"
        >
          {notice}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div
            key={label}
            className="rounded-lg border border-border-default bg-surface-1 p-3"
          >
            <dt className="text-sm text-foreground-secondary">{label}</dt>
            <dd className="mt-1 text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <details className="rounded-lg border border-border-default p-3 text-sm">
        <summary className="cursor-pointer font-medium">
          Queue and maintenance
        </summary>
        <p className="mt-2 text-foreground-secondary">
          Dispatch and exhausted delivery counts come from PostgreSQL. Live
          Cloudflare queue depth, DLQ message counts and the last Cron result
          are unavailable here.
        </p>
        <p className="mt-2 text-foreground-secondary">
          Configured schedules run dispatch recovery every five minutes,
          reconciliation hourly and cleanup daily at 03:15 UTC.
        </p>
        <p className="mt-2 text-foreground-secondary">
          {summary.switches
            .filter(
              ({ paused, environmentEnabled }) => paused || !environmentEnabled,
            )
            .map(({ key }) => key.toLowerCase())
            .join(", ") || "No local media pauses"}
          {summary.switches.some(
            ({ paused, environmentEnabled }) => paused || !environmentEnabled,
          )
            ? " paused or disabled"
            : ""}
          .
        </p>
      </details>
      <nav aria-label="Operation types" className="flex flex-wrap gap-2">
        <Link
          aria-current={result.view === "media" ? "page" : undefined}
          className={`${tab} ${result.view === "media" ? "bg-surface-2 font-semibold" : ""}`}
          href={path}
        >
          Media processing
        </Link>
        <Link
          aria-current={result.view === "imports" ? "page" : undefined}
          className={`${tab} ${result.view === "imports" ? "bg-surface-2 font-semibold" : ""}`}
          href={`${path}?view=imports`}
        >
          Catalogue imports
        </Link>
      </nav>
      <form className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value={result.view} />
        <label className="grid gap-1.5 text-sm">
          Status
          <select
            name="status"
            defaultValue={result.filters.status ?? ""}
            className="h-9 rounded-md border border-border-default bg-surface-1 px-2"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="running">Running</option>
            <option value="failed">Failed</option>
            <option value="finished">Completed</option>
          </select>
        </label>
        <Button type="submit">Apply filter</Button>
      </form>
      <ul className="divide-y divide-border-default rounded-lg border border-border-default">
        {!result.jobs.length && (
          <li className="p-8 text-center text-sm text-foreground-secondary">
            No operations match this filter.
          </li>
        )}
        {result.view === "media"
          ? result.jobs.map((job) => {
              const title = job.asset.title ?? job.asset.season?.series;
              const label = job.asset.person?.name ?? title?.title ?? "Artwork";
              const status =
                job.asset.currentVersionId === job.id
                  ? job.failureCode
                    ? "Active · needs review"
                    : "Active"
                  : job.dispatchAfter
                    ? "Waiting for dispatch"
                    : job.failureCode ||
                        job.failureStage ||
                        job.status === "FAILED"
                      ? "Failed"
                      : job.activatedAt && job.status === "READY"
                        ? "Retained"
                        : job.status === "READY"
                          ? "Awaiting activation"
                          : job.status;
              return (
                <li key={job.id} className="space-y-2 p-3 sm:p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {canReadCatalogue && title ? (
                      <Link
                        className="font-medium hover:underline"
                        href={`/content/catalogue/${title.id}`}
                      >
                        {label}
                      </Link>
                    ) : (
                      <span className="font-medium">{label}</span>
                    )}
                    <span className="text-sm capitalize text-foreground-secondary">
                      {job.asset.purpose.toLowerCase().replaceAll("_", " ")}
                      {job.asset.season && ` · ${job.asset.season.name}`}
                    </span>
                    <Badge>{status}</Badge>
                  </div>
                  <p className="break-words text-xs text-foreground-secondary">
                    {job.id} · Updated {date(job.updatedAt)} UTC
                    {job.dispatchAfter &&
                      ` · Dispatch after ${date(job.dispatchAfter)} UTC`}
                    {job.claimExpiresAt &&
                      ` · Claim expires ${date(job.claimExpiresAt)} UTC`}
                  </p>
                  {(job.failureStage || job.failureCode) && (
                    <p className="text-sm text-foreground-secondary">
                      {job.dispatchAfter && "Previous failure · "}
                      {job.failureStage && `${job.failureStage} · `}
                      {job.failureCode ?? "Failure details unavailable"}
                      {job.failureRetryable && " · Retryable"}
                    </p>
                  )}
                  {canRetry && job.canRetry && (
                    <details className="text-sm">
                      <summary className="cursor-pointer font-medium">
                        Retry operation
                      </summary>
                      <form
                        action={retryMedia}
                        className="mt-2 flex flex-wrap items-center gap-3"
                      >
                        <input type="hidden" name="operation" value={job.id} />
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            required
                            name="confirmed"
                            value="yes"
                          />
                          Confirm retry
                        </label>
                        <Button type="submit" size="sm">
                          Request retry
                        </Button>
                      </form>
                    </details>
                  )}
                </li>
              );
            })
          : result.jobs.map((job) => (
              <li key={job.id} className="space-y-2 p-3 sm:p-4">
                <div className="flex flex-wrap items-center gap-3">
                  {canReadCatalogue &&
                  job.resultTitle &&
                  !job.resultTitle.deletedAt ? (
                    <Link
                      className="font-medium hover:underline"
                      href={`/content/catalogue/${job.resultTitle.id}`}
                    >
                      {job.resultTitle.title}
                    </Link>
                  ) : (
                    <span className="font-medium">
                      {job.resultTitle?.title ?? `${job.titleType} import`}
                    </span>
                  )}
                  <Badge>{job.status}</Badge>
                </div>
                <p className="break-words text-xs text-foreground-secondary">
                  {job.id} · {job.provider} · {job.attemptCount}{" "}
                  {job.attemptCount === 1 ? "attempt" : "attempts"} · Updated{" "}
                  {date(job.updatedAt)} UTC
                  {job.failureCode && ` · ${job.failureCode}`}
                </p>
              </li>
            ))}
      </ul>
      <nav
        aria-label="Operation pages"
        className="flex flex-wrap justify-between gap-3 text-sm"
      >
        <p className="text-foreground-secondary">
          {result.total} operations · Page {result.page} of {result.pages}
        </p>
        <div className="flex gap-4">
          {result.page > 1 && (
            <Link className="hover:underline" href={pageHref(result.page - 1)}>
              Previous
            </Link>
          )}
          {result.page < result.pages && (
            <Link className="hover:underline" href={pageHref(result.page + 1)}>
              Next
            </Link>
          )}
        </div>
      </nav>
      {result.view === "imports" && (
        <section className="space-y-2 rounded-lg border border-border-default p-4">
          <h2 className="font-semibold">Recent failed submissions</h2>
          <p className="text-sm text-foreground-secondary">
            A failed catalogue save rolls back its import operation. Resume the
            retained draft to review the failure and submit again.
          </p>
          {result.failedSubmissions.length ? (
            <ul className="space-y-2 text-sm">
              {result.failedSubmissions.map((event) => (
                <li key={event.id}>
                  {staff.permissions.has(PERMISSION.CONTENT_CREATE) &&
                  event.targetId ? (
                    <Link
                      href={`/content/drafts/${event.targetId}`}
                      className="hover:underline"
                    >
                      Open draft
                    </Link>
                  ) : (
                    <span>Draft {event.targetId}</span>
                  )}{" "}
                  · {event.code ?? "Submission failed"} ·{" "}
                  {date(event.createdAt)} UTC
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground-secondary">
              No failed submissions recorded.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

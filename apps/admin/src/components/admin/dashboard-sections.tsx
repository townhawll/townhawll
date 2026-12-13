import type {
  DashboardAuditRow,
  DashboardMetricCard,
  EnforcementSummary,
  NeedsAttentionItem,
} from "@townhawll/content/admin-dashboard";
import { Badge, cn } from "@townhawll/ui";
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Film,
  Flag,
  MessageSquare,
  ShieldAlert,
  Star,
  Users,
} from "lucide-react";
import Link from "next/link";

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

const METRIC_ICONS = {
  users: Users,
  titles: Film,
  ratings: Star,
  reviews: MessageSquare,
  collections: Bookmark,
  reports: Flag,
} as const;

export function DashboardMetricGrid({
  metrics,
  rangeLabel,
}: {
  metrics: readonly DashboardMetricCard[];
  rangeLabel: string;
}) {
  if (metrics.length === 0) return null;

  return (
    <section aria-label="Key metrics">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map((metric) => {
          const Icon = METRIC_ICONS[metric.id];
          const content = (
            <div className="flex h-full flex-col justify-between gap-2 rounded-lg border border-border-default bg-surface-1 p-3.5 transition-colors hover:border-border-strong">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-foreground-secondary">
                  {metric.label}
                </span>
                <Icon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-foreground-muted"
                />
              </div>
              <div>
                <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                  {NUMBER_FORMAT.format(metric.total)}
                </p>
                <p className="mt-0.5 text-[11px] text-foreground-muted tabular-nums">
                  {metric.newInRange !== null
                    ? `+${NUMBER_FORMAT.format(metric.newInRange)} in ${rangeLabel.toLowerCase()}`
                    : "Lifetime total"}
                </p>
              </div>
            </div>
          );

          return metric.href ? (
            <Link
              className="block rounded-lg"
              href={metric.href}
              key={metric.id}
            >
              {content}
            </Link>
          ) : (
            <div key={metric.id}>{content}</div>
          );
        })}
      </div>
    </section>
  );
}

export function NeedsAttentionSection({
  items,
}: {
  items: readonly NeedsAttentionItem[];
}) {
  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby="dashboard-needs-attention"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2
            className="text-sm font-semibold text-foreground"
            id="dashboard-needs-attention"
          >
            Needs Attention
          </h2>
          <p className="text-xs text-foreground-muted">
            Actionable queues and pending operational items
          </p>
        </div>
      </div>

      <ul className="mt-4 divide-y divide-border-subtle">
        {items.map((item) => {
          const isClear = item.count === 0;
          return (
            <li key={item.id}>
              <Link
                className="group flex items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:text-foreground"
                href={item.href}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  {isClear ? (
                    <CheckCircle2
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-emerald-400"
                    />
                  ) : (
                    <AlertTriangle
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 size-4 shrink-0",
                        item.severity === "danger"
                          ? "text-danger"
                          : "text-warning",
                      )}
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground group-hover:underline">
                      {item.label}
                    </p>
                    <p className="truncate text-xs text-foreground-muted">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Badge
                    variant={
                      isClear
                        ? "neutral"
                        : item.severity === "danger"
                          ? "danger"
                          : "warning"
                    }
                  >
                    <span className="tabular-nums">
                      {NUMBER_FORMAT.format(item.count)}
                    </span>
                  </Badge>
                  <ArrowRight
                    aria-hidden="true"
                    className="size-3.5 text-foreground-muted transition-transform group-hover:translate-x-0.5"
                  />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EnforcementSummarySection({
  enforcement,
}: {
  enforcement: EnforcementSummary;
}) {
  const rows = [
    {
      label: "Active Restrictions",
      count: enforcement.restrictions,
      href: "/moderation/history?type=RESTRICT&state=ACTIVE",
      tone: "text-warning",
    },
    {
      label: "Temporary Bans",
      count: enforcement.temporaryBans,
      href: "/moderation/history?type=BAN&state=ACTIVE",
      tone: "text-danger",
    },
    {
      label: "Permanent Bans",
      count: enforcement.permanentBans,
      href: "/moderation/history?type=BAN&state=ACTIVE",
      tone: "text-danger",
    },
  ] as const;

  return (
    <section
      aria-labelledby="dashboard-enforcement"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert
            aria-hidden="true"
            className="size-4 text-foreground-muted"
          />
          <div>
            <h2
              className="text-sm font-semibold text-foreground"
              id="dashboard-enforcement"
            >
              Account Enforcement
            </h2>
            <p className="text-xs text-foreground-muted">
              Currently active non-expired sanctions
            </p>
          </div>
        </div>
        <Link
          className="text-xs text-foreground-secondary hover:text-foreground hover:underline"
          href="/moderation/history"
        >
          Enforcement history
        </Link>
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {rows.map((row) => (
          <Link
            className="rounded-md border border-border-subtle bg-surface-2/60 p-3 transition-colors hover:bg-surface-hover"
            href={row.href}
            key={row.label}
          >
            <dt className="text-xs font-medium text-foreground-secondary">
              {row.label}
            </dt>
            <dd
              className={cn(
                "mt-1 text-2xl font-semibold tabular-nums",
                row.count > 0 ? row.tone : "text-foreground",
              )}
            >
              {NUMBER_FORMAT.format(row.count)}
            </dd>
          </Link>
        ))}
      </dl>
    </section>
  );
}

export function RecentStaffActivitySection({
  activity,
}: {
  activity: { error: boolean; items: readonly DashboardAuditRow[] };
}) {
  return (
    <section
      aria-labelledby="dashboard-activity"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2
            className="text-sm font-semibold text-foreground"
            id="dashboard-activity"
          >
            Recent Staff Activity
          </h2>
          <p className="text-xs text-foreground-muted">
            Latest recorded staff actions
          </p>
        </div>
        <Link
          className="text-xs text-foreground-secondary hover:text-foreground hover:underline"
          href="/system/audit"
        >
          View audit log
        </Link>
      </div>

      {activity.error ? (
        <p className="mt-4 text-sm text-foreground-secondary">
          Recent activity is temporarily unavailable.
        </p>
      ) : activity.items.length === 0 ? (
        <p className="mt-4 text-sm text-foreground-secondary">
          No audit events recorded yet.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border-subtle">
          {activity.items.map((item) => (
            <li
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              key={item.id}
            >
              <div className="min-w-0">
                <Link
                  className="font-medium text-foreground hover:underline"
                  href={`/system/audit/${item.id}`}
                >
                  {item.actionLabel}
                </Link>
                <p className="mt-0.5 truncate text-xs text-foreground-secondary">
                  <span>{item.actorLabel}</span>
                  {" · "}
                  <span>{item.targetLabel}</span>
                  {" · "}
                  <time title={item.utcTimestamp}>{item.relativeTime}</time>
                </p>
              </div>
              <Badge
                className="capitalize"
                variant={item.result === "failure" ? "danger" : "neutral"}
              >
                {item.result}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

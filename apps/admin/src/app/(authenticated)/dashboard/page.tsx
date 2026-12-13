import {
  CatalogueDistributionChart,
  CommunityActivityChart,
  UserGrowthChart,
} from "@/components/admin/dashboard-charts";
import {
  DashboardMetricGrid,
  EnforcementSummarySection,
  NeedsAttentionSection,
  RecentStaffActivitySection,
} from "@/components/admin/dashboard-sections";
import { loadAdminDashboard } from "@townhawll/content/admin-dashboard";
import {
  DASHBOARD_RANGE_OPTIONS,
  parseDashboardRange,
} from "@townhawll/content/admin-dashboard-format";
import { requireCurrentStaff } from "@/lib/current-staff";
import { cn } from "@townhawll/ui";
import { AlertTriangle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Overview | TownHawll Admin" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ range?: string | string[] }>;
}) {
  const [staff, resolvedParams] = await Promise.all([
    requireCurrentStaff(),
    searchParams ?? Promise.resolve({ range: undefined }),
  ]);
  const range = parseDashboardRange(resolvedParams.range);
  const data = await loadAdminDashboard(staff, range);

  const hasAnySection =
    data.metrics.length > 0 ||
    data.userGrowth !== null ||
    data.communityActivity !== null ||
    data.catalogueDistribution !== null ||
    data.needsAttention.length > 0 ||
    data.enforcement !== null ||
    data.activity !== null;

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Overview
          </h1>
          <p className="text-xs text-foreground-muted">
            Operational metrics and recent activity · {data.rangeLabel}
          </p>
        </div>

        <nav
          aria-label="Date range"
          className="inline-flex items-center rounded-md border border-border-default bg-surface-1 p-0.5"
        >
          {DASHBOARD_RANGE_OPTIONS.map((option) => {
            const active = option.value === data.range;
            return (
              <Link
                aria-current={active ? "true" : undefined}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors duration-fast",
                  active
                    ? "bg-accent-muted text-foreground ring-1 ring-inset ring-accent/25"
                    : "text-foreground-secondary hover:text-foreground",
                )}
                href={`/dashboard?range=${option.value}`}
                key={option.value}
              >
                {option.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {data.maintenanceNotices.length > 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-warning/10 px-4 py-2.5 text-xs text-foreground"
          role="status"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-warning"
            />
            <span>{data.maintenanceNotices.join(" ")}</span>
          </div>
          <Link
            className="font-medium text-foreground underline underline-offset-2"
            href="/operations/jobs"
          >
            Manage operations
          </Link>
        </div>
      ) : null}

      <DashboardMetricGrid
        metrics={data.metrics}
        rangeLabel={data.rangeLabel}
      />

      {data.userGrowth || data.communityActivity ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.userGrowth ? (
            <UserGrowthChart
              data={data.userGrowth}
              rangeLabel={data.rangeLabel}
            />
          ) : null}
          {data.communityActivity ? (
            <CommunityActivityChart
              data={data.communityActivity}
              rangeLabel={data.rangeLabel}
            />
          ) : null}
        </div>
      ) : null}

      {data.needsAttention.length > 0 || data.catalogueDistribution ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {data.needsAttention.length > 0 ? (
            <NeedsAttentionSection items={data.needsAttention} />
          ) : null}
          {data.catalogueDistribution ? (
            <CatalogueDistributionChart
              buckets={data.catalogueDistribution.buckets}
              totalPublished={data.catalogueDistribution.totalPublished}
            />
          ) : null}
        </div>
      ) : null}

      {data.enforcement || data.activity ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {data.enforcement ? (
            <EnforcementSummarySection enforcement={data.enforcement} />
          ) : null}
          {data.activity ? (
            <RecentStaffActivitySection activity={data.activity} />
          ) : null}
        </div>
      ) : null}

      {!hasAnySection ? (
        <div className="rounded-lg border border-border-default bg-surface-1 p-6 text-sm text-foreground-secondary">
          No operational dashboard sections are assigned to your current role.
        </div>
      ) : null}
    </div>
  );
}

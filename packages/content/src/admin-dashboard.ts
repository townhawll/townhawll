import { listActivity } from "@townhawll/audit/activity";
import { PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { db } from "@townhawll/db";
import { activeSanctions } from "@townhawll/db/account-enforcement";
import { createLogger, serializeSafeError } from "@townhawll/observability";

import {
  buildCatalogueDistribution,
  buildTimeSeriesBuckets,
  formatAuditActionLabel,
  formatAuditTargetLabel,
  formatRelativeTimestamp,
  getDashboardRangeBounds,
  mapBucketCounts,
  type CatalogueDistributionBucket,
  type DashboardRange,
  type RawBucketCount,
} from "./admin-dashboard-format.ts";
import { catalogueOperationsSummary } from "./catalogue-operations.ts";
import { publicCatalogueVisibility } from "./public-catalogue-policy.ts";

const logger = createLogger("admin.dashboard");

export interface DashboardMetricCard {
  href?: string;
  id: "users" | "titles" | "ratings" | "reviews" | "collections" | "reports";
  label: string;
  newInRange: number | null;
  total: number;
}

export interface UserGrowthSeries {
  points: { date: string; label: string; users: number }[];
  totalInRange: number;
}

export interface CommunityActivitySeries {
  points: {
    collections: number;
    date: string;
    follows: number;
    label: string;
    ratings: number;
    reviews: number;
  }[];
  totalsInRange: {
    collections: number;
    follows: number;
    ratings: number;
    reviews: number;
  };
}

export interface NeedsAttentionItem {
  count: number;
  description: string;
  href: string;
  id: string;
  label: string;
  severity: "warning" | "danger" | "neutral";
}

export interface EnforcementSummary {
  permanentBans: number;
  restrictions: number;
  temporaryBans: number;
}

export interface DashboardAuditRow {
  actionLabel: string;
  actorLabel: string;
  id: string;
  relativeTime: string;
  result: string;
  targetLabel: string;
  utcTimestamp: string;
}

export interface AdminDashboardData {
  activity: {
    error: boolean;
    items: DashboardAuditRow[];
  } | null;
  catalogueDistribution: {
    buckets: CatalogueDistributionBucket[];
    totalPublished: number;
  } | null;
  communityActivity: CommunityActivitySeries | null;
  enforcement: EnforcementSummary | null;
  maintenanceNotices: string[];
  metrics: DashboardMetricCard[];
  needsAttention: NeedsAttentionItem[];
  range: DashboardRange;
  rangeLabel: string;
  userGrowth: UserGrowthSeries | null;
}

async function queryDailyOrWeeklyBuckets(
  granularity: "day" | "week",
  query: "users" | "ratings" | "reviews" | "collections" | "follows",
  start: Date,
): Promise<RawBucketCount[]> {
  const unit = granularity === "week" ? "week" : "day";

  switch (query) {
    case "users":
      return db.$queryRaw<RawBucketCount[]>`
        SELECT DATE_TRUNC(${unit}, created_at AT TIME ZONE 'UTC') AS bucket, COUNT(*)::int AS count
        FROM users
        WHERE created_at >= ${start}
        GROUP BY 1
        ORDER BY 1 ASC
      `;
    case "ratings":
      return db.$queryRaw<RawBucketCount[]>`
        SELECT DATE_TRUNC(${unit}, created_at AT TIME ZONE 'UTC') AS bucket, COUNT(*)::int AS count
        FROM ratings
        WHERE created_at >= ${start}
        GROUP BY 1
        ORDER BY 1 ASC
      `;
    case "reviews":
      return db.$queryRaw<RawBucketCount[]>`
        SELECT DATE_TRUNC(${unit}, created_at AT TIME ZONE 'UTC') AS bucket, COUNT(*)::int AS count
        FROM reviews
        WHERE created_at >= ${start}
        GROUP BY 1
        ORDER BY 1 ASC
      `;
    case "collections":
      return db.$queryRaw<RawBucketCount[]>`
        SELECT DATE_TRUNC(${unit}, created_at AT TIME ZONE 'UTC') AS bucket, COUNT(*)::int AS count
        FROM collections
        WHERE source = 'COMMUNITY' AND deleted_at IS NULL AND created_at >= ${start}
        GROUP BY 1
        ORDER BY 1 ASC
      `;
    case "follows":
      return db.$queryRaw<RawBucketCount[]>`
        SELECT DATE_TRUNC(${unit}, created_at AT TIME ZONE 'UTC') AS bucket, COUNT(*)::int AS count
        FROM user_follows
        WHERE created_at >= ${start}
        GROUP BY 1
        ORDER BY 1 ASC
      `;
  }
}

export async function loadAdminDashboard(
  staff: StaffContext,
  range: DashboardRange,
): Promise<AdminDashboardData> {
  const now = new Date();
  const {
    start,
    label: rangeLabel,
    granularity,
  } = getDashboardRangeBounds(range, now);
  const buckets = buildTimeSeriesBuckets(range, now);

  const canUsers = staff.permissions.has(PERMISSION.USERS_READ);
  const canContent = staff.permissions.has(PERMISSION.CONTENT_READ);
  const canContentCreate = staff.permissions.has(PERMISSION.CONTENT_CREATE);
  const canModeration = staff.permissions.has(PERMISSION.MODERATION_READ);
  const canOperations = staff.permissions.has(PERMISSION.OPERATIONS_READ);
  const canAi =
    staff.permissions.has(PERMISSION.AI_READ) ||
    staff.permissions.has(PERMISSION.AI_VERIFY);
  const canAudit = staff.permissions.has(PERMISSION.AUDIT_READ);

  const activeSanctionWhere = activeSanctions(now);

  const [
    usersResult,
    contentResult,
    draftsResult,
    moderationResult,
    operationsResult,
    aiResult,
    activityResult,
  ] = await Promise.allSettled([
    canUsers
      ? Promise.all([
          db.user.count(),
          db.user.count({ where: { createdAt: { gte: start } } }),
          queryDailyOrWeeklyBuckets(granularity, "users", start),
        ])
      : null,
    canContent
      ? Promise.all([
          db.title.count({ where: publicCatalogueVisibility }),
          db.title.count({
            where: { ...publicCatalogueVisibility, createdAt: { gte: start } },
          }),
          db.title.groupBy({
            by: ["type", "isAnime"],
            where: publicCatalogueVisibility,
            _count: { _all: true },
          }),
          db.rating.count(),
          db.rating.count({ where: { createdAt: { gte: start } } }),
          db.review.count(),
          db.review.count({
            where: { createdAt: { gte: start } },
          }),
          db.collection.count({
            where: { source: "COMMUNITY", deletedAt: null },
          }),
          db.collection.count({
            where: {
              source: "COMMUNITY",
              deletedAt: null,
              createdAt: { gte: start },
            },
          }),
          queryDailyOrWeeklyBuckets(granularity, "ratings", start),
          queryDailyOrWeeklyBuckets(granularity, "reviews", start),
          queryDailyOrWeeklyBuckets(granularity, "collections", start),
          queryDailyOrWeeklyBuckets(granularity, "follows", start),
        ])
      : null,
    canContentCreate
      ? db.editorialImportDraft.count({
          where: {
            status: { in: ["WORKING", "READY"] },
            discardedAt: null,
            importedTitleId: null,
          },
        })
      : null,
    canModeration
      ? Promise.all([
          db.report.count({ where: { status: "PENDING" } }),
          db.report.count({
            where: { status: "PENDING", createdAt: { gte: start } },
          }),
          db.moderationAction.count({
            where: { ...activeSanctionWhere, type: "RESTRICT" },
          }),
          db.moderationAction.count({
            where: {
              ...activeSanctionWhere,
              type: "BAN",
              expiresAt: { not: null },
            },
          }),
          db.moderationAction.count({
            where: { ...activeSanctionWhere, type: "BAN", expiresAt: null },
          }),
        ])
      : null,
    canOperations ? catalogueOperationsSummary(staff) : null,
    canAi
      ? Promise.all([
          db.aiEnrichmentProposal.count({ where: { status: "PENDING" } }),
          db.aiEnrichmentOperation.count({
            where: { status: { in: ["PENDING", "RUNNING", "FAILED"] } },
          }),
        ])
      : null,
    canAudit ? listActivity(staff, { page: 1 }, "recent") : null,
  ]);

  for (const [section, result] of [
    ["users", usersResult],
    ["content", contentResult],
    ["drafts", draftsResult],
    ["moderation", moderationResult],
    ["operations", operationsResult],
    ["ai", aiResult],
    ["activity", activityResult],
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

  const metrics: DashboardMetricCard[] = [];
  let userGrowth: UserGrowthSeries | null = null;
  if (usersResult.status === "fulfilled" && usersResult.value !== null) {
    const [totalUsers, newUsers, userBuckets] = usersResult.value;
    metrics.push({
      id: "users",
      label: "Registered Users",
      total: totalUsers,
      newInRange: newUsers,
    });
    const counts = mapBucketCounts(buckets, userBuckets);
    userGrowth = {
      points: buckets.map((bucket, index) => ({
        date: bucket.date,
        label: bucket.label,
        users: counts[index] ?? 0,
      })),
      totalInRange: counts.reduce((sum, count) => sum + count, 0),
    };
  }

  let catalogueDistribution: AdminDashboardData["catalogueDistribution"] = null;
  let communityActivity: CommunityActivitySeries | null = null;
  if (contentResult.status === "fulfilled" && contentResult.value !== null) {
    const [
      totalTitles,
      newTitles,
      distributionRows,
      totalRatings,
      newRatings,
      totalReviews,
      newReviews,
      totalCollections,
      newCollections,
      ratingBuckets,
      reviewBuckets,
      collectionBuckets,
      followBuckets,
    ] = contentResult.value;

    metrics.push(
      {
        id: "titles",
        label: "Published Titles",
        total: totalTitles,
        newInRange: newTitles,
        href: "/content/catalogue?status=PUBLISHED",
      },
      {
        id: "ratings",
        label: "Total Ratings",
        total: totalRatings,
        newInRange: newRatings,
      },
      {
        id: "reviews",
        label: "Written Reviews",
        total: totalReviews,
        newInRange: newReviews,
      },
      {
        id: "collections",
        label: "User Collections",
        total: totalCollections,
        newInRange: newCollections,
      },
    );

    const distributionBuckets = buildCatalogueDistribution(distributionRows);
    catalogueDistribution = {
      buckets: distributionBuckets,
      totalPublished: totalTitles,
    };

    const ratingsSeries = mapBucketCounts(buckets, ratingBuckets);
    const reviewsSeries = mapBucketCounts(buckets, reviewBuckets);
    const collectionsSeries = mapBucketCounts(buckets, collectionBuckets);
    const followsSeries = mapBucketCounts(buckets, followBuckets);

    communityActivity = {
      points: buckets.map((bucket, index) => ({
        date: bucket.date,
        label: bucket.label,
        ratings: ratingsSeries[index] ?? 0,
        reviews: reviewsSeries[index] ?? 0,
        collections: collectionsSeries[index] ?? 0,
        follows: followsSeries[index] ?? 0,
      })),
      totalsInRange: {
        ratings: ratingsSeries.reduce((sum, v) => sum + v, 0),
        reviews: reviewsSeries.reduce((sum, v) => sum + v, 0),
        collections: collectionsSeries.reduce((sum, v) => sum + v, 0),
        follows: followsSeries.reduce((sum, v) => sum + v, 0),
      },
    };
  }

  const needsAttention: NeedsAttentionItem[] = [];
  let enforcement: EnforcementSummary | null = null;

  if (
    moderationResult.status === "fulfilled" &&
    moderationResult.value !== null
  ) {
    const [
      pendingReports,
      newPendingReports,
      restrictions,
      temporaryBans,
      permanentBans,
    ] = moderationResult.value;

    metrics.push({
      id: "reports",
      label: "Pending Reports",
      total: pendingReports,
      newInRange: newPendingReports,
      href: "/moderation/reports?status=PENDING",
    });

    needsAttention.push({
      id: "pending-reports",
      label: "Pending moderation reports",
      description: "Reports awaiting staff triage",
      count: pendingReports,
      href: "/moderation/reports?status=PENDING",
      severity: pendingReports > 0 ? "danger" : "neutral",
    });

    enforcement = {
      restrictions,
      temporaryBans,
      permanentBans,
    };
  }

  if (draftsResult.status === "fulfilled" && draftsResult.value !== null) {
    needsAttention.push({
      id: "editorial-drafts",
      label: "Editorial drafts in progress",
      description: "Active import drafts not yet published",
      count: draftsResult.value,
      href: "/content/new",
      severity: draftsResult.value > 0 ? "warning" : "neutral",
    });
  }

  const maintenanceNotices: string[] = [];
  if (
    operationsResult.status === "fulfilled" &&
    operationsResult.value !== null
  ) {
    const ops = operationsResult.value;
    const failedImports = ops.imports.FAILED ?? 0;
    const failedTotal = ops.failedMedia + failedImports + ops.failedSubmissions;
    needsAttention.push({
      id: "failed-operations",
      label: "Failed catalogue & media operations",
      description: `${ops.failedMedia} media, ${failedImports} imports, ${ops.failedSubmissions} recent submissions`,
      count: failedTotal,
      href: "/operations/jobs?status=failed",
      severity: failedTotal > 0 ? "danger" : "neutral",
    });

    for (const sw of ops.switches) {
      if (sw.paused) {
        maintenanceNotices.push(
          `Catalogue ${sw.key.toLowerCase()} is currently paused.`,
        );
      }
    }
  }

  if (aiResult.status === "fulfilled" && aiResult.value !== null) {
    const [pendingProposals, activeOrFailedOps] = aiResult.value;
    const aiTotal = pendingProposals + activeOrFailedOps;
    needsAttention.push({
      id: "ai-enrichment",
      label: "Pending AI enrichment & verification",
      description: `${pendingProposals} proposals, ${activeOrFailedOps} operations`,
      count: aiTotal,
      href: "/content/new",
      severity: aiTotal > 0 ? "warning" : "neutral",
    });
  }

  let activity: AdminDashboardData["activity"] = null;
  if (canAudit) {
    if (activityResult.status === "rejected") {
      activity = { error: true, items: [] };
    } else if (activityResult.value !== null) {
      const list = activityResult.value;
      activity = {
        error: false,
        items: list.events.slice(0, 6).map((event) => ({
          id: event.id,
          actorLabel: event.actor.name ?? event.actorId,
          actionLabel: formatAuditActionLabel(event.action),
          targetLabel: formatAuditTargetLabel(event.targetType, event.targetId),
          relativeTime: formatRelativeTimestamp(event.createdAt, now),
          utcTimestamp: `${event.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
          result: event.result.toLowerCase(),
        })),
      };
    }
  }

  return {
    range,
    rangeLabel,
    metrics,
    userGrowth,
    communityActivity,
    catalogueDistribution,
    needsAttention,
    enforcement,
    activity,
    maintenanceNotices,
  };
}

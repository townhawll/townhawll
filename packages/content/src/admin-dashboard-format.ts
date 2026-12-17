import type { TitleType } from "@townhawll/db";

export type DashboardRange = "7d" | "30d" | "90d";

export const DASHBOARD_RANGE_OPTIONS: readonly {
  days: number;
  granularity: "day" | "week";
  label: string;
  value: DashboardRange;
}[] = [
  { value: "7d", label: "Last 7 days", days: 7, granularity: "day" },
  { value: "30d", label: "Last 30 days", days: 30, granularity: "day" },
  { value: "90d", label: "Last 90 days", days: 90, granularity: "week" },
];

export function parseDashboardRange(
  raw?: string | string[] | null,
): DashboardRange {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "7d" || value === "30d" || value === "90d") return value;
  return "30d";
}

export function getDashboardRangeBounds(
  range: DashboardRange,
  now = new Date(),
): {
  days: number;
  granularity: "day" | "week";
  label: string;
  start: Date;
  end: Date;
} {
  const option =
    DASHBOARD_RANGE_OPTIONS.find((item) => item.value === range) ??
    DASHBOARD_RANGE_OPTIONS[1]!;

  const end = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59,
      999,
    ),
  );
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - (option.days - 1),
      0,
      0,
      0,
      0,
    ),
  );

  return {
    days: option.days,
    end,
    granularity: option.granularity,
    label: option.label,
    start,
  };
}

function utcMondayKey(date: Date): string {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface TimeSeriesBucket {
  date: string;
  label: string;
}

const SHORT_MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function buildTimeSeriesBuckets(
  range: DashboardRange,
  now = new Date(),
): TimeSeriesBucket[] {
  const { start, end, granularity } = getDashboardRangeBounds(range, now);
  const buckets: TimeSeriesBucket[] = [];
  const seen = new Set<string>();

  if (granularity === "day") {
    const cursor = new Date(start);
    while (cursor <= end) {
      const key = utcDayKey(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        buckets.push({
          date: key,
          label: SHORT_MONTH_DAY.format(cursor),
        });
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return buckets;
  }

  const cursor = new Date(start);
  while (cursor <= end) {
    const key = utcMondayKey(cursor);
    if (!seen.has(key)) {
      seen.add(key);
      const parsed = new Date(`${key}T00:00:00.000Z`);
      buckets.push({
        date: key,
        label: SHORT_MONTH_DAY.format(parsed),
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return buckets;
}

export interface RawBucketCount {
  bucket: Date;
  count: number;
}

export function mapBucketCounts(
  buckets: readonly TimeSeriesBucket[],
  rows: readonly RawBucketCount[],
): number[] {
  const byKey = new Map<string, number>();
  for (const row of rows) {
    const key = utcDayKey(new Date(row.bucket));
    byKey.set(key, (byKey.get(key) ?? 0) + Number(row.count));
  }
  return buckets.map((bucket) => byKey.get(bucket.date) ?? 0);
}

export interface CatalogueDistributionBucket {
  color: string;
  count: number;
  href: string;
  key: "GAME" | "MOVIE" | "SERIES" | "ANIME";
  label: string;
}

export function buildCatalogueDistribution(
  rows: readonly {
    _count: { _all: number };
    isAnime: boolean;
    type: TitleType;
  }[],
): CatalogueDistributionBucket[] {
  let games = 0;
  let movies = 0;
  let series = 0;
  let anime = 0;

  for (const row of rows) {
    const count = row._count._all;
    if (row.isAnime) {
      anime += count;
    } else if (row.type === "GAME") {
      games += count;
    } else if (row.type === "MOVIE") {
      movies += count;
    } else if (row.type === "SERIES") {
      series += count;
    }
  }

  return [
    {
      key: "GAME",
      label: "Games",
      count: games,
      color: "#8b5cf6",
      href: "/content/catalogue?type=GAME&status=PUBLISHED",
    },
    {
      key: "MOVIE",
      label: "Movies",
      count: movies,
      color: "#3b82f6",
      href: "/content/catalogue?type=MOVIE&status=PUBLISHED",
    },
    {
      key: "SERIES",
      label: "TV Shows",
      count: series,
      color: "#10b981",
      href: "/content/catalogue?type=SERIES&status=PUBLISHED",
    },
    {
      key: "ANIME",
      label: "Anime",
      count: anime,
      color: "#f59e0b",
      href: "/content/catalogue?status=PUBLISHED",
    },
  ];
}

const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  "catalogue.import.completed": "Completed catalogue import",
  "catalogue.import.started": "Started catalogue import",
  "catalogue.import.submission_failed": "Catalogue import submission failed",
  "catalogue.title.create": "Created title",
  "catalogue.title.delete": "Deleted title",
  "catalogue.title.publish": "Published title",
  "catalogue.title.unpublish": "Unpublished title",
  "catalogue.title.update": "Updated title",
  "editorial.collection.create": "Created editorial collection",
  "editorial.collection.publish": "Published editorial collection",
  "editorial.collection.update": "Updated editorial collection",
  "moderation.action.ban": "Banned user account",
  "moderation.action.hide_collection": "Hid collection",
  "moderation.action.hide_review": "Hid review",
  "moderation.action.restrict": "Restricted user account",
  "moderation.action.revoke": "Revoked moderation enforcement",
  "moderation.action.unhide_collection": "Restored hidden collection",
  "moderation.action.unhide_review": "Restored hidden review",
  "moderation.action.warn": "Issued account warning",
  "moderation.report.note": "Added moderation note",
  "moderation.report.status": "Updated report status",
  "operations.media.retry": "Retried failed media processing",
  "operations.switch.update": "Updated operations switch",
  "staff.invite": "Invited staff member",
  "staff.roles.update": "Updated staff roles",
  "staff.status.update": "Updated staff status",
  "taxonomy.create": "Created taxonomy term",
  "taxonomy.merge": "Merged taxonomy terms",
  "taxonomy.retire": "Retired taxonomy term",
  "taxonomy.update": "Updated taxonomy term",
};

export function formatAuditActionLabel(action: string): string {
  const mapped = AUDIT_ACTION_LABELS[action];
  if (mapped) return mapped;

  const parts = action
    .split(/[._]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return action;
  return parts
    .map((part, index) =>
      index === 0
        ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
        : part.toLowerCase(),
    )
    .join(" ");
}

export function formatAuditTargetLabel(
  targetType?: string | null,
  targetId?: string | null,
): string {
  const type = targetType?.trim();
  const id = targetId?.trim();
  if (!type && !id) return "System";
  const normalizedType = type
    ? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase()
    : "Target";
  if (!id) return normalizedType;
  const shortId = id.length > 14 ? `${id.slice(0, 10)}…` : id;
  return `${normalizedType} · ${shortId}`;
}

export function formatRelativeTimestamp(date: Date, now = new Date()): string {
  const diffSeconds = Math.max(
    0,
    Math.floor((now.getTime() - date.getTime()) / 1000),
  );
  if (diffSeconds < 60) return "Just now";
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return SHORT_MONTH_DAY.format(date);
}

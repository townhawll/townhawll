import { describe, expect, it } from "vitest";

import {
  buildCatalogueDistribution,
  buildTimeSeriesBuckets,
  formatAuditActionLabel,
  formatAuditTargetLabel,
  formatRelativeTimestamp,
  getDashboardRangeBounds,
  mapBucketCounts,
  parseDashboardRange,
} from "./admin-dashboard-format.ts";

describe("admin-dashboard-format", () => {
  it("parses date ranges with 30d default", () => {
    expect(parseDashboardRange(undefined)).toBe("30d");
    expect(parseDashboardRange("invalid")).toBe("30d");
    expect(parseDashboardRange("7d")).toBe("7d");
    expect(parseDashboardRange("90d")).toBe("90d");
    expect(parseDashboardRange(["7d", "90d"])).toBe("7d");
  });

  it("builds zero-filled daily buckets for 7d and 30d, and weekly buckets for 90d", () => {
    const now = new Date("2026-12-14T10:30:00.000Z");

    const bounds7 = getDashboardRangeBounds("7d", now);
    expect(bounds7.start.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(bounds7.granularity).toBe("day");

    const buckets7 = buildTimeSeriesBuckets("7d", now);
    expect(buckets7).toHaveLength(7);
    expect(buckets7[0]?.date).toBe("2026-12-08");
    expect(buckets7[6]?.date).toBe("2026-12-14");

    const buckets30 = buildTimeSeriesBuckets("30d", now);
    expect(buckets30).toHaveLength(30);

    const buckets90 = buildTimeSeriesBuckets("90d", now);
    expect(buckets90.length).toBeGreaterThanOrEqual(13);
    expect(buckets90.length).toBeLessThanOrEqual(14);

    const mapped = mapBucketCounts(buckets7, [
      { bucket: new Date("2026-12-08T00:00:00.000Z"), count: 3 },
      { bucket: new Date("2026-12-14T00:00:00.000Z"), count: 5 },
    ]);
    expect(mapped).toStrictEqual([3, 0, 0, 0, 0, 0, 5]);
  });

  it("classifies published catalogue distribution without double-counting anime", () => {
    const distribution = buildCatalogueDistribution([
      { type: "GAME", isAnime: false, _count: { _all: 10 } },
      { type: "MOVIE", isAnime: false, _count: { _all: 12 } },
      { type: "MOVIE", isAnime: true, _count: { _all: 4 } },
      { type: "SERIES", isAnime: false, _count: { _all: 6 } },
      { type: "SERIES", isAnime: true, _count: { _all: 8 } },
    ]);

    expect(
      distribution.map(({ key, count }) => ({ key, count })),
    ).toStrictEqual([
      { key: "GAME", count: 10 },
      { key: "MOVIE", count: 12 },
      { key: "SERIES", count: 6 },
      { key: "ANIME", count: 12 },
    ]);
  });

  it("formats audit action labels, targets, and relative timestamps", () => {
    expect(formatAuditActionLabel("moderation.action.warn")).toBe(
      "Issued account warning",
    );
    expect(formatAuditActionLabel("custom.domain.event_name")).toBe(
      "Custom domain event name",
    );
    expect(formatAuditTargetLabel("TITLE", "cm1234567890abcdef")).toBe(
      "Title · cm12345678…",
    );
    expect(formatAuditTargetLabel(null, null)).toBe("System");

    const now = new Date("2026-12-14T12:00:00.000Z");
    expect(
      formatRelativeTimestamp(new Date("2026-12-14T11:59:30.000Z"), now),
    ).toBe("Just now");
    expect(
      formatRelativeTimestamp(new Date("2026-12-14T11:45:00.000Z"), now),
    ).toBe("15m ago");
    expect(
      formatRelativeTimestamp(new Date("2026-12-14T09:00:00.000Z"), now),
    ).toBe("3h ago");
    expect(
      formatRelativeTimestamp(new Date("2026-12-11T12:00:00.000Z"), now),
    ).toBe("3d ago");
  });
});

import { describe, expect, it } from "vitest";

import {
  getUpcomingWindowEnd,
  parseUpcomingWindow,
} from "./public-discovery.ts";

describe("upcoming homepage window", () => {
  it("parses valid upcoming windows and defaults to all", () => {
    expect(parseUpcomingWindow(undefined)).toBe("all");
    expect(parseUpcomingWindow("invalid")).toBe("all");
    expect(parseUpcomingWindow("week")).toBe("week");
    expect(parseUpcomingWindow("MONTH")).toBe("month");
    expect(parseUpcomingWindow(["quarter", "year"])).toBe("quarter");
  });

  it("computes upper date bounds for week, month, quarter, and year", () => {
    const today = new Date("2026-12-14T00:00:00.000Z");

    expect(getUpcomingWindowEnd("all", today)).toBeNull();
    expect(
      getUpcomingWindowEnd("week", today)?.toISOString().slice(0, 10),
    ).toBe("2026-12-21");
    expect(
      getUpcomingWindowEnd("month", today)?.toISOString().slice(0, 10),
    ).toBe("2027-01-13");
    expect(
      getUpcomingWindowEnd("quarter", today)?.toISOString().slice(0, 10),
    ).toBe("2027-03-14");
    expect(
      getUpcomingWindowEnd("year", today)?.toISOString().slice(0, 10),
    ).toBe("2026-12-31");
  });
});

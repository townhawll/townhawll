import { getEffectivePermissions } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { loadAdminDashboard } from "@townhawll/content/admin-dashboard";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { requireCurrentStaff } from "@/lib/current-staff";
import DashboardPage from "./page";

vi.mock("@/lib/current-staff", () => ({ requireCurrentStaff: vi.fn() }));
vi.mock("@townhawll/content/admin-dashboard", () => ({
  loadAdminDashboard: vi.fn(),
}));

function staffWith(...roles: StaffContext["roles"]) {
  vi.mocked(requireCurrentStaff).mockResolvedValue({
    userId: "dashboard-fixture",
    name: "Dashboard fixture",
    email: "fixture@example.invalid",
    username: null,
    accountStatus: "ACTIVE",
    roles,
    permissions: getEffectivePermissions(roles),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

it("renders overview metrics, charts, enforcement, and human-readable audit activity for OWNER", async () => {
  staffWith("OWNER");
  vi.mocked(loadAdminDashboard).mockResolvedValue({
    range: "7d",
    rangeLabel: "Last 7 days",
    metrics: [
      { id: "users", label: "Registered Users", total: 42, newInRange: 5 },
      {
        id: "titles",
        label: "Published Titles",
        total: 15,
        newInRange: 2,
        href: "/content/catalogue?status=PUBLISHED",
      },
    ],
    userGrowth: {
      points: [{ date: "2026-12-14", label: "Dec 14", users: 5 }],
      totalInRange: 5,
    },
    communityActivity: {
      points: [
        {
          date: "2026-12-14",
          label: "Dec 14",
          ratings: 10,
          reviews: 3,
          collections: 1,
          follows: 4,
        },
      ],
      totalsInRange: { ratings: 10, reviews: 3, collections: 1, follows: 4 },
    },
    catalogueDistribution: {
      totalPublished: 15,
      buckets: [
        {
          key: "GAME",
          label: "Games",
          count: 3,
          color: "#8b5cf6",
          href: "/content/catalogue?type=GAME&status=PUBLISHED",
        },
        {
          key: "MOVIE",
          label: "Movies",
          count: 12,
          color: "#3b82f6",
          href: "/content/catalogue?type=MOVIE&status=PUBLISHED",
        },
      ],
    },
    needsAttention: [
      {
        id: "pending-reports",
        label: "Pending moderation reports",
        description: "Reports awaiting staff triage",
        count: 4,
        href: "/moderation/reports?status=PENDING",
        severity: "danger",
      },
    ],
    enforcement: { restrictions: 1, temporaryBans: 2, permanentBans: 0 },
    activity: {
      error: false,
      items: [
        {
          id: "evt-1",
          actorLabel: "Alex",
          actionLabel: "Issued account warning",
          targetLabel: "User · user-123",
          relativeTime: "5m ago",
          utcTimestamp: "2026-12-14 00:00 UTC",
          result: "success",
        },
      ],
    },
    maintenanceNotices: ["Catalogue processing is currently paused."],
  });

  const html = renderToStaticMarkup(
    await DashboardPage({ searchParams: Promise.resolve({ range: "7d" }) }),
  );
  expect(loadAdminDashboard).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "dashboard-fixture" }),
    "7d",
  );
  expect(html).toContain("Overview");
  expect(html).toContain("Last 7 days");
  expect(html).toContain("Registered Users");
  expect(html).toContain("Published Titles");
  expect(html).toContain("User Growth");
  expect(html).toContain("Community Activity");
  expect(html).toContain("Catalogue Distribution");
  expect(html).toContain("Needs Attention");
  expect(html).toContain("Account Enforcement");
  expect(html).toContain("Issued account warning");
  expect(html).toContain("Catalogue processing is currently paused.");
});

it("hides unauthorized sections when dashboard returns only permitted data", async () => {
  staffWith("CONTENT_EDITOR");
  vi.mocked(loadAdminDashboard).mockResolvedValue({
    range: "30d",
    rangeLabel: "Last 30 days",
    metrics: [
      {
        id: "titles",
        label: "Published Titles",
        total: 15,
        newInRange: 2,
        href: "/content/catalogue?status=PUBLISHED",
      },
    ],
    userGrowth: null,
    communityActivity: null,
    catalogueDistribution: null,
    needsAttention: [],
    enforcement: null,
    activity: null,
    maintenanceNotices: [],
  });

  const html = renderToStaticMarkup(await DashboardPage({}));
  expect(html).toContain("Published Titles");
  expect(html).not.toContain("Registered Users");
  expect(html).not.toContain("Account Enforcement");
  expect(html).not.toContain("/system/audit");
  expect(html).not.toContain("/operations/jobs");
});

it("renders graceful fallback when audit activity fails", async () => {
  staffWith("OWNER");
  vi.mocked(loadAdminDashboard).mockResolvedValue({
    range: "30d",
    rangeLabel: "Last 30 days",
    metrics: [],
    userGrowth: null,
    communityActivity: null,
    catalogueDistribution: null,
    needsAttention: [],
    enforcement: null,
    activity: { error: true, items: [] },
    maintenanceNotices: [],
  });

  const html = renderToStaticMarkup(await DashboardPage({}));
  expect(html).toContain("Recent activity is temporarily unavailable.");
});

import { getEffectivePermissions } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { listActivity } from "@townhawll/audit/activity";
import type { catalogueAdmin } from "@townhawll/content/catalogue-admin";
import { catalogueOperationsSummary } from "@townhawll/content/catalogue-operations";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { requireCurrentStaff } from "@/lib/current-staff";
import DashboardPage from "./page";

vi.mock("@/lib/current-staff", () => ({ requireCurrentStaff: vi.fn() }));
vi.mock("@townhawll/audit/activity", () => ({ listActivity: vi.fn() }));
const { counts } = vi.hoisted(() => ({
  counts: vi.fn<typeof catalogueAdmin.counts>(),
}));
vi.mock("@townhawll/content/catalogue-admin", () => ({
  catalogueAdmin: { counts },
}));
vi.mock("@townhawll/content/catalogue-operations", () => ({
  catalogueOperationsSummary: vi.fn(),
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
  counts.mockResolvedValue([
    { type: "MOVIE", publicationStatus: "PUBLISHED", count: 12 },
  ]);
  vi.mocked(listActivity).mockResolvedValue({
    events: [],
    filters: { q: "", sort: "newest", page: 1 },
    pages: 1,
    page: 1,
    total: 0,
  });
  vi.mocked(catalogueOperationsSummary).mockResolvedValue({
    imports: {},
    pendingMedia: 3,
    processingMedia: 1,
    failedMedia: 2,
    failedSubmissions: 1,
    dispatchDue: 1,
    deliveryExhausted: 0,
    interrupted: 0,
    switches: [
      {
        key: "PROCESSING",
        paused: true,
        revision: 1,
        environmentEnabled: true,
      },
    ],
  });
});

it("uses the shared queries for catalogue counts, audit activity and operation warnings", async () => {
  staffWith("OWNER");
  const html = renderToStaticMarkup(await DashboardPage());
  expect(html).toContain("12 published movies");
  expect(html).toContain("No audit events yet.");
  expect(html).toContain("Processing media");
  expect(html).toContain("processing paused.");
  expect(listActivity).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "dashboard-fixture" }),
    {},
    "recent",
  );
});

it("skips restricted queries and links for editorial-only staff", async () => {
  staffWith("CONTENT_EDITOR");
  const html = renderToStaticMarkup(await DashboardPage());
  expect(html).toContain("12 published movies");
  expect(html).not.toContain("/system/audit");
  expect(html).not.toContain("/operations/jobs");
  expect(listActivity).not.toHaveBeenCalled();
  expect(catalogueOperationsSummary).not.toHaveBeenCalled();
});

it("keeps other sections available if a summary fails", async () => {
  staffWith("OWNER");
  vi.mocked(listActivity).mockRejectedValue(new Error("fixture-only details"));
  const html = renderToStaticMarkup(await DashboardPage());
  expect(html).toContain("Recent activity is temporarily unavailable.");
  expect(html).not.toContain("fixture-only details");
  expect(html).toContain("12 published movies");
  expect(html).toContain("Processing media");
});

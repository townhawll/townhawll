import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { PERMISSION } from "@townhawll/auth/permissions";
import type { PeopleList } from "@townhawll/content/people-contracts";
import PeoplePage from "./page";

const { list, redirect, requirePermission } = vi.hoisted(() => ({
  list: vi.fn<(staff: unknown, filters: unknown) => Promise<PeopleList>>(),
  redirect: vi.fn<(path: string) => never>(() => {
    throw new Error("Redirect to results");
  }),
  requirePermission: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/form", () => ({ default: "form" }));
vi.mock("@townhawll/content/people-admin", () => ({ peopleAdmin: { list } }));
vi.mock("@/lib/current-staff", () => ({
  requireCurrentPermission: requirePermission,
}));
vi.mock("@/components/people/people-add-dialog", () => ({
  PeopleAddButton: () => <button>Add person</button>,
}));
vi.mock("@/components/people/people-row-actions", () => ({
  PeopleRowActions: () => null,
}));
vi.mock("@/components/filter-select", () => ({ FilterSelect: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  requirePermission.mockResolvedValue({
    permissions: new Set([PERMISSION.CONTENT_READ]),
  });
});

it("returns to the last matching page after a deletion or archive empties the current page", async () => {
  list.mockResolvedValue({ items: [], page: 2, pageSize: 25, total: 25 });
  await expect(
    PeoplePage({
      searchParams: Promise.resolve({
        q: "Stage Name",
        status: "all",
        provider: "TMDB",
        sort: "updated",
        page: "2",
      }),
    }),
  ).rejects.toThrow("Redirect to results");
  expect(redirect).toHaveBeenCalledWith(
    "/content/people?q=Stage+Name&status=all&provider=TMDB&sort=updated",
  );
});

it("passes filters and sorting to the directory service, preserves them in pagination and hides Add for readers", async () => {
  list.mockResolvedValue({ items: [], page: 1, pageSize: 1, total: 2 });
  const html = renderToStaticMarkup(
    await PeoplePage({
      searchParams: Promise.resolve({
        q: "Stage",
        status: "archived",
        provider: "unmapped",
        sort: "name-desc",
        pageSize: "1",
        creditType: "CAST",
        portrait: "missing",
      }),
    }),
  );
  expect(requirePermission).toHaveBeenCalledWith(
    PERMISSION.CONTENT_READ,
    "/content/people",
  );
  expect(list.mock.calls[0]?.[1]).toEqual({
    q: "Stage",
    status: "archived",
    provider: "unmapped",
    sort: "name-desc",
    page: 1,
    pageSize: 1,
    creditType: "CAST",
    portrait: "missing",
  });
  expect(html).toContain(
    "q=Stage&amp;status=archived&amp;provider=unmapped&amp;creditType=CAST&amp;portrait=missing&amp;sort=name-desc&amp;page=2&amp;pageSize=1",
  );
  expect(html).not.toContain("Add person");
});

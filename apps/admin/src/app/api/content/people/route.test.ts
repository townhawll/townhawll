import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { POST as mutate } from "./[personId]/route";

const { getCurrentStaffState, list, create, update } = vi.hoisted(() => ({
  getCurrentStaffState: vi.fn(),
  list: vi.fn(() => Promise.resolve({ items: [] })),
  create: vi.fn(() => Promise.resolve({ id: "person" })),
  update: vi.fn(() => Promise.resolve({ id: "person" })),
}));
vi.mock("@/lib/current-staff", () => ({ getCurrentStaffState }));
vi.mock("@townhawll/content/people-admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@townhawll/content/people-admin")>()),
  peopleAdmin: { list, create, mutate: update },
}));

const url = "http://localhost:3001/api/content/people";
const staff = { userId: "staff" };
const payload = (body: object, origin = "http://localhost:3001") =>
  new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { origin, "content-type": "application/json" },
  });
beforeEach(() => {
  vi.clearAllMocks();
  getCurrentStaffState.mockResolvedValue({ status: "authorized", staff });
});

it("validates query filters and requires authenticated staff", async () => {
  getCurrentStaffState.mockResolvedValueOnce({ status: "unauthenticated" });
  expect((await GET(new Request(url))).status).toBe(401);
  expect((await GET(new Request(`${url}?pageSize=200`))).status).toBe(400);
  expect(list).not.toHaveBeenCalled();
  const response = await GET(
    new Request(`${url}?q=Alias&status=archived&page=2`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(list).toHaveBeenCalledWith(staff, {
    q: "Alias",
    status: "archived",
    sort: "name",
    page: 2,
    pageSize: 25,
  });
});

it("rejects foreign origins, unexpected fields and unconfirmed deletion before running writes", async () => {
  const createInput = { action: "create", person: { name: "Person" } };
  expect(
    (await POST(payload(createInput, "https://different.example"))).status,
  ).toBe(403);
  expect(
    (
      await POST(
        payload({
          action: "create",
          person: { name: "Person", roles: ["OWNER"] },
        }),
      )
    ).status,
  ).toBe(400);
  expect(create).not.toHaveBeenCalled();
  expect((await POST(payload(createInput))).status).toBe(200);
  const context = { params: Promise.resolve({ personId: "person" }) };
  const deletion = {
    action: "delete",
    revision: "2026-01-01T00:00:00.000Z",
    reason: "Remove unused person",
  };
  expect((await mutate(payload(deletion), context)).status).toBe(400);
  expect(update).not.toHaveBeenCalled();
  expect(
    (await mutate(payload({ ...deletion, confirmed: true }), context)).status,
  ).toBe(200);
});

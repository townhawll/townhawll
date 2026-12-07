import { expect, it, vi } from "vitest";
import { POST } from "./route";

const { mutate, staffState } = vi.hoisted(() => ({
  mutate: vi.fn(() => Promise.resolve({ publicationStatus: "PUBLISHED" })),
  staffState: vi.fn(),
}));
vi.mock("@townhawll/content/catalogue-admin", () => ({
  catalogueAdmin: { mutate },
}));
vi.mock("@/lib/current-staff", () => ({ getCurrentStaffState: staffState }));

it("allows an exact loopback authority and rejects a mismatched origin before calling the mutation", async () => {
  staffState.mockResolvedValue({
    status: "authorized",
    staff: { userId: "staff" },
  });
  const context = { params: Promise.resolve({ titleId: "test-title" }) };
  const request = (origin: string) =>
    new Request("http://localhost:3001/api/content/catalogue/test-title", {
      method: "POST",
      headers: {
        origin,
        host: "127.0.0.1:3001",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "publish",
        revision: "2026-12-08T00:00:00.000Z",
        confirmed: true,
      }),
    });
  for (const origin of [
    "https://127.0.0.1:3001",
    "http://127.0.0.1:3002",
    "http://other.example",
  ]) {
    expect((await POST(request(origin), context)).status).toBe(403);
  }
  expect(mutate).not.toHaveBeenCalled();
  const forged = new Request(
    "https://admin.example/api/content/catalogue/test-title",
    {
      method: "POST",
      headers: {
        origin: "https://other.example",
        host: "other.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "publish",
        revision: "2026-12-08T00:00:00.000Z",
        confirmed: true,
      }),
    },
  );
  expect((await POST(forged, context)).status).toBe(403);
  expect((await POST(request("http://127.0.0.1:3001"), context)).status).toBe(
    200,
  );
  expect(mutate).toHaveBeenCalledTimes(1);
});

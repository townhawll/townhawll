import { expect, it, vi } from "vitest";
import { POST } from "./route";

const { command, staffState } = vi.hoisted(() => ({
  command: vi.fn(),
  staffState: vi.fn(),
}));
vi.mock("@townhawll/content/game-child-admin", async (load) => ({
  ...(await load<typeof import("@townhawll/content/game-child-admin")>()),
  runGameChildAdminCommand: command,
}));
vi.mock("@/lib/current-staff", () => ({ getCurrentStaffState: staffState }));

it("enforces staff authentication and same-origin requests before calling the child service", async () => {
  const request = (origin = "http://127.0.0.1:3001") =>
    new Request("http://localhost:3001/api/content/game-children", {
      method: "POST",
      headers: {
        origin,
        host: "127.0.0.1:3001",
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "lookup", input: { kind: "parent" } }),
    });
  staffState.mockResolvedValue({ status: "unauthenticated" });
  expect((await POST(request())).status).toBe(401);
  staffState.mockResolvedValue({
    status: "authorized",
    staff: { userId: "staff" },
  });
  expect((await POST(request("http://other.example"))).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue([{ id: "parent-id", name: "Parent game" }]);
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ok: true,
    data: [{ id: "parent-id", name: "Parent game" }],
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogueDiscoveryError } from "@townhawll/content/discovery-contracts";
import { createDiscoveryHandler } from "./discovery-handler";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { captureException } from "@sentry/nextjs";

const service = { search: vi.fn(), check: vi.fn(), generate: vi.fn() };
const handler = createDiscoveryHandler(service);
function request(input: unknown, origin = "http://localhost:3001") {
  return new Request("http://localhost:3001/api/content/discovery", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(input),
  });
}
beforeEach(() => vi.resetAllMocks());
describe("authorized discovery HTTP boundary", () => {
  it.each(["GAME", "MOVIE", "SERIES"])(
    "dispatches %s search without generation",
    async (type) => {
      service.search.mockResolvedValueOnce({
        results: [],
        nextPage: null,
        page: 1,
      });
      const response = await handler(
        request({
          action: "search",
          input: { mode: "query", type, query: "test" },
        }),
      );
      expect(response.status).toBe(200);
      expect(service.search).toHaveBeenCalledWith(
        { mode: "query", type, query: "test", page: 1 },
        expect.any(String),
        expect.any(AbortSignal),
      );
      expect(service.generate).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-request-id")).toBeTruthy();
    },
  );
  it("checks only the selected source and generates only on the explicit action", async () => {
    service.check.mockResolvedValueOnce({ checked: true });
    expect(
      (await handler(request({ action: "check", source: "signed-source" })))
        .status,
    ).toBe(200);
    expect(service.generate).not.toHaveBeenCalled();
    service.generate.mockResolvedValueOnce({ status: "generated" });
    expect(
      (await handler(request({ action: "generate", source: "signed-source" })))
        .status,
    ).toBe(200);
    expect(service.generate).toHaveBeenCalledOnce();
  });
  it.each([
    "AUTH_REQUIRED",
    "FORBIDDEN",
    "CHECK_FAILED",
    "RATE_LIMITED",
  ] as const)("returns safe %s failures", async (code) => {
    service.check.mockRejectedValueOnce(new CatalogueDiscoveryError(code));
    const response = await handler(
      request({ action: "check", source: "source" }),
    );
    expect(response.status).toBe(
      {
        AUTH_REQUIRED: 401,
        FORBIDDEN: 403,
        CHECK_FAILED: 503,
        RATE_LIMITED: 429,
      }[code],
    );
    expect(await response.json()).toMatchObject({ ok: false, code });
    expect(captureException).not.toHaveBeenCalled();
  });
  it("rejects cross-origin, malformed and excessive requests before dispatch", async () => {
    expect(
      (
        await handler(
          request(
            { action: "check", source: "source" },
            "https://other.example",
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await handler(
          request({
            action: "search",
            input: { mode: "id", type: "MOVIE", id: "../123" },
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handler(
          request({ action: "check", source: "a".repeat(33 * 1024) }),
        )
      ).status,
    ).toBe(400);
    const bad = request({});
    expect(
      (await handler(new Request(bad, { body: "{malformed" }))).status,
    ).toBe(400);
    expect(service.search).not.toHaveBeenCalled();
    expect(service.check).not.toHaveBeenCalled();
  });
  it("does not leak raw provider/database failures", async () => {
    service.generate.mockRejectedValueOnce(
      new Error("secret credential raw payload"),
    );
    const response = await handler(
      request({ action: "generate", source: "source" }),
    );
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret credential");
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({ code: "UNEXPECTED" }),
      expect.any(Object),
    );
  });
});

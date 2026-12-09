import { beforeEach, describe, it, expect, vi } from "vitest";
import { createAiEditorialHandler } from "./ai-editorial-handler";
import { EnrichmentError } from "@townhawll/ai";
const execute = vi.fn(),
  handler = createAiEditorialHandler({ execute });
const request = (body: unknown, origin = "http://localhost:3001") =>
  new Request("http://localhost:3001/api/content/enrichment", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
beforeEach(() => vi.resetAllMocks());
describe("editorial AI HTTP boundary", () => {
  it("returns only safe proposal status and small draft receipts", async () => {
    execute.mockResolvedValue({
      state: null,
      draft: {
        id: "draft",
        revision: 1,
        status: "WORKING",
        currentStep: 1,
        updatedAt: "now",
        document: { source: { privateRaw: "excluded" }, edits: {} },
      },
    });
    const response = await handler(
      request({ action: "status", draftId: crypto.randomUUID() }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("privateRaw");
  });
  it.each([
    "FORBIDDEN",
    "NOT_FOUND",
    "CONFLICT",
    "RATE_LIMITED",
    "UNAVAILABLE",
  ] as const)("classifies %s safely", async (code) => {
    execute.mockRejectedValue(new EnrichmentError(code));
    const response = await handler(
      request({ action: "status", draftId: crypto.randomUUID() }),
    );
    expect(response.status).toBe(
      {
        FORBIDDEN: 403,
        NOT_FOUND: 404,
        CONFLICT: 409,
        RATE_LIMITED: 429,
        UNAVAILABLE: 503,
      }[code],
    );
  });
  it("rejects other origins, invalid JSON and oversized input before domain work", async () => {
    expect(
      (await handler(request({}, "https://untrusted.example"))).status,
    ).toBe(403);
    expect((await handler(request({ value: "x".repeat(5000) }))).status).toBe(
      400,
    );
    expect(execute).not.toHaveBeenCalled();
  });
  it("hides sensitive unexpected errors", async () => {
    execute.mockRejectedValue(new Error("password=private-secret"));
    expect(await (await handler(request({}))).text()).not.toContain(
      "private-secret",
    );
  });
});

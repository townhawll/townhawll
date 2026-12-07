import { beforeEach, describe, expect, it, vi } from "vitest";
import type { createEditorialService } from "@townhawll/content/editorial-server";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { initialEditorialDocument } from "@townhawll/content/editorial";
import { handoff } from "../../../../packages/content/src/editorial/fixtures.ts";
import { createEditorialHandler } from "./editorial-handler";
import { revalidatePath } from "next/cache";
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Service = ReturnType<typeof createEditorialService>;
const service = {
  biographies: vi.fn<Service["biographies"]>(),
  biography: vi.fn<Service["biography"]>(),
  person: vi.fn<Service["person"]>(),
  get: vi.fn<Service["get"]>(),
  save: vi.fn<Service["save"]>(),
  review: vi.fn<Service["review"]>(),
  submit: vi.fn<Service["submit"]>(),
  discard: vi.fn<Service["discard"]>(),
  mediaStatus: vi.fn<Service["mediaStatus"]>(),
  mediaHistory: vi.fn<Service["mediaHistory"]>(),
  replaceMedia: vi.fn<Service["replaceMedia"]>(),
  rollbackMedia: vi.fn<Service["rollbackMedia"]>(),
  retryMedia: vi.fn<Service["retryMedia"]>(),
};
const handler = createEditorialHandler(service),
  id = "11111111-1111-4111-8111-111111111111";
const document = initialEditorialDocument(handoff());
const payload = {
  action: "save",
  id,
  revision: 0,
  currentStep: 3,
  edits: document.edits,
};
function request(body: unknown, origin = "http://localhost:3001") {
  return new Request("http://localhost:3001/api/content/drafts", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
beforeEach(() => vi.resetAllMocks());
describe("editorial HTTP operations", () => {
  it("submits the reviewed revision and returns the canonical receipt", async () => {
    const value = { action: "submit", id, revision: 3 } as const;
    const receipt = {
      id,
      slug: "reviewed-movie-2020",
      title: "Reviewed Movie",
    };
    service.submit.mockResolvedValueOnce(receipt);
    const response = await handler(request(value));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: receipt });
    expect(service.submit).toHaveBeenCalledWith(value, expect.any(String));
    service.submit.mockRejectedValueOnce(new EditorialDraftError("CONFLICT"));
    expect((await handler(request(value))).status).toBe(409);
  });
  it.each(["biographies", "biography"] as const)(
    "delegates %s to the protected service and returns durable biography state",
    async (action) => {
      const payload = {
        action,
        id,
        revision: 1,
        ...(action === "biography"
          ? {
              identity: { provider: "TMDB", entity: "person", id: "1234" },
              decision: "ACCEPTED",
            }
          : {}),
      };
      service[action].mockResolvedValueOnce({
        id,
        creatorId: "staff",
        revision: 2,
        currentStep: 5,
        status: "WORKING",
        createdAt: "2026-10-24T10:00:00Z",
        updatedAt: "2026-10-24T10:10:00Z",
        document: { ...document, biographies: [], biographyReviews: [] },
      });
      const response = await handler(request(payload));
      expect(response.status).toBe(200);
      expect(service[action]).toHaveBeenCalledWith(payload, expect.any(String));
      expect(await response.json()).toMatchObject({
        data: { revision: 2, biographies: [], biographyReviews: [] },
      });
      service[action].mockRejectedValueOnce(
        new EditorialDraftError("FORBIDDEN"),
      );
      expect((await handler(request(payload))).status).toBe(403);
      expect(
        (await handler(request({ ...payload, revision: -1 }))).status,
      ).toBe(400);
    },
  );
  it("uses an authorized, revision-checked person operation and returns saved resolution context", async () => {
    service.person.mockResolvedValueOnce({
      id,
      creatorId: "staff",
      revision: 2,
      currentStep: 5,
      status: "WORKING",
      createdAt: "2026-10-24T10:00:00Z",
      updatedAt: "2026-10-24T10:10:00Z",
      document: { ...document, personDetails: [] },
    });
    const value = {
      action: "person",
      id,
      revision: 1,
      identity: { provider: "TMDB", entity: "person", id: "1234" },
    };
    const response = await handler(request(value));
    expect(response.status).toBe(200);
    expect(service.person).toHaveBeenCalledWith(value, expect.any(String));
    const body: unknown = await response.json();
    expect(body).toMatchObject({ data: { revision: 2, personDetails: [] } });
    expect(body).not.toHaveProperty("data.source");
    expect(
      (
        await handler(
          request({
            ...value,
            identity: { provider: "TMDB", entity: "movie", id: "1234" },
          }),
        )
      ).status,
    ).toBe(400);
  });
  it("returns a small save receipt without returning the immutable provider snapshot", async () => {
    service.save.mockResolvedValueOnce({
      id,
      creatorId: "staff",
      revision: 1,
      currentStep: 3,
      status: "WORKING",
      createdAt: "2026-10-24T10:00:00Z",
      updatedAt: "2026-10-24T10:10:00Z",
      document,
    });
    const response = await handler(request(payload));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      data: { revision: 1, edits: document.edits },
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(service.save).toHaveBeenCalledOnce();
    expect(revalidatePath).toHaveBeenCalledWith("/content/new");
    expect(revalidatePath).toHaveBeenCalledWith(`/content/drafts/${id}`);
  });
  it.each(["AUTH_REQUIRED", "FORBIDDEN", "CONFLICT", "NOT_FOUND"] as const)(
    "preserves safe %s responses",
    async (code) => {
      service.save.mockRejectedValueOnce(new EditorialDraftError(code));
      const response = await handler(request(payload));
      expect(response.status).toBe(
        { AUTH_REQUIRED: 401, FORBIDDEN: 403, CONFLICT: 409, NOT_FOUND: 404 }[
          code
        ],
      );
      expect(await response.json()).toMatchObject({ ok: false, code });
    },
  );
  it("rejects cross-origin writes, actor spoofing, source replacement and unconfirmed discard", async () => {
    expect(
      (await handler(request(payload, "https://other.example"))).status,
    ).toBe(403);
    for (const bad of [
      { ...payload, creatorId: "other" },
      { ...payload, edits: { ...document.edits, source: {} } },
      { action: "discard", id, revision: 0, confirmed: false },
    ])
      expect((await handler(request(bad))).status).toBe(400);
    expect(service.save).not.toHaveBeenCalled();
    expect(service.discard).not.toHaveBeenCalled();
  });
  it("bounds JSON requests and never exposes unexpected error messages", async () => {
    expect(
      (
        await handler(
          request({ ...payload, unexpected: "x".repeat(1200 * 1024) }),
        )
      ).status,
    ).toBe(400);
    service.save.mockRejectedValueOnce(new Error("private-db-secret"));
    const response = await handler(request(payload));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-db-secret");
  });
});

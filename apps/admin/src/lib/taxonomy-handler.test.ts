import { describe, it, expect, vi } from "vitest";
import { createTaxonomyHandler } from "./taxonomy-handler";
import { TaxonomyError } from "@townhawll/content/taxonomy-contracts";
function setup() {
  const service = {
    vocabulary: vi.fn(() =>
      Promise.resolve({ version: "a".repeat(64), terms: [] }),
    ),
    list: vi.fn(() =>
      Promise.resolve({
        version: "a".repeat(64),
        items: [],
        page: 1,
        total: 0,
      }),
    ),
    detail: vi.fn(() =>
      Promise.resolve({
        usage: { titles: 0, drafts: 0, titleTypes: [], draftTypes: [] },
        history: [],
      }),
    ),
    previewMerge: vi.fn(() =>
      Promise.resolve({
        sourceRevision: 0,
        destinationRevision: 0,
        titleAssociations: 0,
        duplicateAssociations: 0,
        drafts: 0,
        impactVersion: "a".repeat(64),
        sourceName: "Source",
        destinationName: "Destination",
        sourceDefinition: null,
        destinationDefinition: null,
        omittedAliases: [],
      }),
    ),
    mutate: vi.fn(() =>
      Promise.resolve({ id: "record_id", affected: undefined }),
    ),
  };
  return { service, handle: createTaxonomyHandler(service) };
}
const url = "http://localhost:3001/api/content/taxonomy";
const post = (body: string, origin = "http://localhost:3001") =>
  new Request(url, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body,
  });
describe("taxonomy authorized transport", () => {
  it("keeps reads non-mutating and responses uncached", async () => {
    const { service, handle } = setup();
    const response = await handle(new Request(url + "?view=vocabulary"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(service.vocabulary).toHaveBeenCalledOnce();
    expect(service.mutate).not.toHaveBeenCalled();
  });
  it("routes management reads through their permission-checked service methods", async () => {
    const { service, handle } = setup();
    await handle(new Request(url + "?kind=keywords&status=RETIRED"));
    expect(service.list).toHaveBeenCalledWith({
      kind: "keywords",
      status: "RETIRED",
    });
    service.list.mockRejectedValueOnce(new TaxonomyError("FORBIDDEN"));
    expect((await handle(new Request(url))).status).toBe(403);
  });
  it("rejects cross-origin, malformed and oversized mutations", async () => {
    const { service, handle } = setup();
    expect((await handle(post("{}", "https://evil.example"))).status).toBe(403);
    expect((await handle(post("invalid json"))).status).toBe(400);
    expect((await handle(post("x".repeat(17000)))).status).toBe(400);
    expect(service.mutate).not.toHaveBeenCalled();
  });
  it("uses the same shared mutation boundary and retains request IDs", async () => {
    const { service, handle } = setup();
    const response = await handle(post(JSON.stringify({ action: "retire" })));
    expect(response.status).toBe(200);
    expect(service.mutate).toHaveBeenCalledWith(
      { action: "retire" },
      expect.any(String),
    );
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });
  it("handles stale revisions and unsafe internal errors without exposing inputs", async () => {
    const { service, handle } = setup();
    service.mutate.mockRejectedValueOnce(new TaxonomyError("CONFLICT"));
    expect((await handle(post("{}"))).status).toBe(409);
    service.mutate.mockRejectedValueOnce(
      new Error("sensitive internal credential"),
    );
    const response = await handle(post("{}"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(
      "sensitive internal credential",
    );
  });
});

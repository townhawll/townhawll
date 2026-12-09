import { describe, expect, it, vi } from "vitest";
import { createCatalogueDiscoveryService } from "./discovery.ts";
import {
  summarizeProviderTitle,
  type DiscoveryProviders,
} from "./discovery-providers.ts";
import {
  discoverySearchSchema,
  type DiscoveryType,
} from "./discovery-contracts.ts";
import { createDiscoverySource } from "./discovery-source.ts";
import { validFixture, staffFixture } from "./fixtures.ts";
import type { DuplicateCheckResult } from "./contracts.ts";
import type { DuplicateLookupInput } from "./duplicates.ts";

const requestId = "discovery-request-fixture";
const empty: DuplicateCheckResult = {
  exact: [],
  possible: [],
  truncated: false,
};
function setup(
  type: DiscoveryType = "MOVIE",
  findWorkingDraft?: NonNullable<
    Parameters<typeof createCatalogueDiscoveryService>[0]["findWorkingDraft"]
  >,
) {
  const candidate = validFixture("123", type).candidate;
  const summary = summarizeProviderTitle(candidate.title);
  const providers = {
    search: vi
      .fn<DiscoveryProviders["search"]>()
      .mockResolvedValue({ summaries: [summary], nextPage: 2 }),
    lookup: vi.fn<DiscoveryProviders["lookup"]>().mockResolvedValue(summary),
    details: vi
      .fn<DiscoveryProviders["details"]>()
      .mockResolvedValue(candidate),
    supplement: vi
      .fn<DiscoveryProviders["supplement"]>()
      .mockResolvedValue(undefined),
  } satisfies DiscoveryProviders;
  const duplicates = vi
    .fn<(input: DuplicateLookupInput) => Promise<DuplicateCheckResult>>()
    .mockResolvedValue(empty);
  const requireStaff = vi.fn(() => Promise.resolve(staffFixture()));
  const recordGenerated = vi.fn(() => Promise.resolve(undefined));
  const rateLimit = vi.fn(() =>
    Promise.resolve({ allowed: true, remaining: 10, retryAfterSeconds: 60 }),
  );
  const logger = { warn: vi.fn(), error: vi.fn() };
  const service = createCatalogueDiscoveryService({
    requireStaff,
    secret: () => "s".repeat(32),
    providers,
    duplicates,
    recordGenerated,
    rateLimit,
    logger,
    ...(findWorkingDraft && { findWorkingDraft }),
  });
  return {
    service,
    providers,
    duplicates,
    requireStaff,
    recordGenerated,
    rateLimit,
    logger,
    candidate,
    summary,
  };
}
const exact = (
  publicationStatus: "DRAFT" | "PUBLISHED" | "HIDDEN" | "ARCHIVED",
  deleted = false,
): DuplicateCheckResult => ({
  exact: [
    {
      titleId: "canonical-title",
      title: "Stored title",
      type: "MOVIE",
      publicationStatus,
      deleted,
      evidence: [{ kind: "PROVIDER_MAPPING", value: "TMDB:movie:123" }],
    },
  ],
  possible: [],
  truncated: false,
});

describe("provider search and quick checks", () => {
  it("requires an explicit reason for every possible match and rechecks newly discovered matches", async () => {
    const t = setup();
    const matches = { ...empty, possible: exact("DRAFT").exact };
    t.duplicates.mockResolvedValue(matches);
    const result = (
      await t.service.search(
        { mode: "id", type: "MOVIE", id: "123" },
        requestId,
      )
    ).results[0]!;
    const decision = {
      titleIds: ["canonical-title"],
      reason: "A different release with a distinct original identity.",
    };
    await expect(
      t.service.generate(result.source, requestId, undefined, {
        ...decision,
        reason: "yes",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(t.providers.details).not.toHaveBeenCalled();
    expect(
      (await t.service.generate(result.source, requestId, undefined, decision))
        .status,
    ).toBe("generated");
    t.duplicates.mockResolvedValueOnce(matches).mockResolvedValueOnce({
      ...matches,
      possible: [
        ...matches.possible,
        { ...matches.possible[0]!, titleId: "newly-discovered" },
      ],
    });
    expect(
      (await t.service.generate(result.source, requestId, undefined, decision))
        .status,
    ).toBe("blocked");
    t.duplicates.mockResolvedValue(exact("PUBLISHED"));
    expect(
      (await t.service.generate(result.source, requestId, undefined, decision))
        .status,
    ).toBe("blocked");
  });
  it.each(["GAME", "MOVIE", "SERIES"] as const)(
    "searches %s and checks lightweight results without full normalization/fetch",
    async (type) => {
      const t = setup(type);
      const page = await t.service.search(
        { mode: "query", type, query: "  Example  ", page: 2 },
        requestId,
      );
      expect(t.providers.search).toHaveBeenCalledWith(
        type,
        "Example",
        2,
        undefined,
      );
      expect(page.nextPage).toBe(2);
      const result = page.results[0]!;
      const preview = await t.service.check(result.source, requestId);
      expect(preview.summary).toEqual(t.summary);
      expect(t.duplicates).toHaveBeenCalledOnce();
      expect(t.providers.details).not.toHaveBeenCalled();
      expect(t.providers.supplement).not.toHaveBeenCalled();
      expect(t.recordGenerated).not.toHaveBeenCalled();
      expect(preview.summary.thumbnailUrl).toBeNull();
    },
  );
  it.each(["GAME", "MOVIE", "SERIES"] as const)(
    "exact %s ID lookup uses only identity summary retrieval",
    async (type) => {
      const t = setup(type);
      await t.service.search({ mode: "id", type, id: "123" }, requestId);
      expect(t.providers.lookup).toHaveBeenCalledExactlyOnceWith(
        type,
        "123",
        undefined,
      );
      expect(t.providers.search).not.toHaveBeenCalled();
      expect(t.providers.details).not.toHaveBeenCalled();
    },
  );
  it.each([
    {},
    null,
    { mode: "query", type: "SHOW", query: "name" },
    { mode: "query", type: "GAME", query: " " },
    { mode: "query", type: "GAME", query: 'x"; limit 100;' },
    { mode: "query", type: "MOVIE", query: "x", page: 501 },
    { mode: "query", type: "MOVIE", query: "x", page: 0 },
    { mode: "id", type: "MOVIE", id: "0" },
    { mode: "id", type: "MOVIE", id: "../123" },
    { mode: "id", type: "MOVIE", id: "2147483648" },
  ])("rejects malformed input %j before provider calls", async (input) => {
    const t = setup();
    expect(discoverySearchSchema.safeParse(input).success).toBe(false);
    await expect(t.service.search(input, requestId)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(t.providers.search).not.toHaveBeenCalled();
  });
  it("handles empty searches and missing exact IDs", async () => {
    const t = setup();
    t.providers.search.mockResolvedValueOnce({ summaries: [], nextPage: null });
    expect(
      (
        await t.service.search(
          { mode: "query", type: "MOVIE", query: "missing" },
          requestId,
        )
      ).results,
    ).toEqual([]);
    t.providers.lookup.mockResolvedValueOnce(null);
    expect(
      (
        await t.service.search(
          { mode: "id", type: "MOVIE", id: "999" },
          requestId,
        )
      ).results,
    ).toEqual([]);
  });
  it("fails closed when the catalogue check fails", async () => {
    const t = setup(),
      result = (
        await t.service.search(
          { mode: "id", type: "MOVIE", id: "123" },
          requestId,
        )
      ).results[0]!;
    t.duplicates.mockRejectedValue(new Error("private-db-password"));
    await expect(
      t.service.check(result.source, requestId),
    ).rejects.toMatchObject({ code: "CHECK_FAILED" });
    await expect(
      t.service.generate(result.source, requestId),
    ).rejects.toMatchObject({ code: "CHECK_FAILED" });
    expect(t.providers.details).not.toHaveBeenCalled();
    expect(JSON.stringify(t.logger.error.mock.calls)).not.toContain(
      "private-db-password",
    );
  });
});

describe("explicit candidate generation", () => {
  it("never resumes a draft when the source already has a deleted canonical match", async () => {
    const findWorkingDraft = vi.fn(() => Promise.resolve({ id: "old-draft" }));
    const t = setup("MOVIE", findWorkingDraft);
    t.duplicates.mockResolvedValue(exact("DRAFT", true));
    const { source } = (
      await t.service.search(
        { mode: "id", type: "MOVIE", id: "123" },
        requestId,
      )
    ).results[0]!;
    const preview = await t.service.check(source, requestId);
    expect(preview.duplicates.exact[0]?.deleted).toBe(true);
    expect(preview.workingDraft).toBeUndefined();
    const generated = await t.service.generate(source, requestId);
    expect(generated.status).toBe("blocked");
    expect(findWorkingDraft).not.toHaveBeenCalled();
    expect(t.providers.details).not.toHaveBeenCalled();
  });
  it.each(["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"] as const)(
    "blocks existing %s titles before full retrieval",
    async (status) => {
      const t = setup(),
        result = (
          await t.service.search(
            { mode: "id", type: "MOVIE", id: "123" },
            requestId,
          )
        ).results[0]!;
      t.duplicates.mockResolvedValue(exact(status));
      const preview = await t.service.check(result.source, requestId);
      expect(preview.duplicates.exact[0]?.publicationStatus).toBe(status);
      expect((await t.service.generate(result.source, requestId)).status).toBe(
        "blocked",
      );
      expect(t.providers.details).not.toHaveBeenCalled();
    },
  );
  it("blocks deleted records, possible matches and truncated matches without an unsafe acknowledgement bypass", async () => {
    for (const matches of [
      exact("DRAFT", true),
      { ...empty, possible: exact("DRAFT").exact },
      { ...empty, truncated: true },
    ]) {
      const t = setup(),
        result = (
          await t.service.search(
            { mode: "id", type: "MOVIE", id: "123" },
            requestId,
          )
        ).results[0]!;
      t.duplicates.mockResolvedValue(matches);
      expect((await t.service.generate(result.source, requestId)).status).toBe(
        "blocked",
      );
      expect(t.providers.details).not.toHaveBeenCalled();
    }
  });
  it.each(["GAME", "MOVIE", "SERIES"] as const)(
    "fetches supported %s details only on generation and returns an unsaved typed handoff",
    async (type) => {
      const t = setup(type),
        result = (
          await t.service.search({ mode: "id", type, id: "123" }, requestId)
        ).results[0]!;
      expect(t.providers.details).not.toHaveBeenCalled();
      const generated = await t.service.generate(result.source, requestId);
      expect(t.providers.details).toHaveBeenCalledOnce();
      expect(t.duplicates).toHaveBeenCalledTimes(2);
      if (generated.status !== "generated")
        throw new Error("Expected generated candidate.");
      expect(generated.handoff.kind).toBe("UNSAVED_EDITORIAL_CANDIDATE");
      expect(generated.handoff.validation.errors).toEqual([]);
      expect(generated.handoff).not.toHaveProperty("canonicalTitleId");
      expect(generated.handoff).not.toHaveProperty("operationId");
      expect(t.recordGenerated).toHaveBeenCalledOnce();
      expect(t.providers.supplement).not.toHaveBeenCalled();
    },
  );
  it("rechecks full mappings after normalization and blocks a newly discovered duplicate", async () => {
    const t = setup(),
      result = (
        await t.service.search(
          { mode: "id", type: "MOVIE", id: "123" },
          requestId,
        )
      ).results[0]!;
    t.duplicates
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(exact("HIDDEN"));
    expect((await t.service.generate(result.source, requestId)).status).toBe(
      "blocked",
    );
    expect(t.recordGenerated).not.toHaveBeenCalled();
  });
  it("uses Steam supplementation only for one confirmed mapping", async () => {
    const t = setup("GAME"),
      result = (
        await t.service.search(
          { mode: "id", type: "GAME", id: "123" },
          requestId,
        )
      ).results[0]!;
    t.candidate.title.mappings.push({
      ...t.candidate.title.mappings[0]!,
      identity: { provider: "STEAM", entity: "app", id: "620" },
    });
    const generated = await t.service.generate(result.source, requestId);
    expect(t.providers.supplement).toHaveBeenCalledOnce();
    if (generated.status !== "generated")
      throw new Error("Expected optional enrichment to remain non-blocking.");
    expect(generated.handoff.validation.warnings).toContainEqual({
      code: "STEAM_SUPPLEMENT_UNAVAILABLE",
      path: "gameSupplement",
    });
  });
});

describe("discovery security", () => {
  it.each(
    ([[], ["MODERATOR"], ["TECHNICAL_ADMIN"]] as const).map((roles) => ({
      roles,
    })),
  )(
    "rejects roles $roles before provider/database access",
    async ({ roles }) => {
      const t = setup();
      t.requireStaff.mockResolvedValue(staffFixture("staff", [...roles]));
      await expect(
        t.service.search(
          { mode: "query", type: "MOVIE", query: "title" },
          requestId,
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(t.providers.search).not.toHaveBeenCalled();
      expect(t.duplicates).not.toHaveBeenCalled();
    },
  );
  it("applies shared rate limits and propagates cancellation", async () => {
    const t = setup();
    t.rateLimit.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
    await expect(
      t.service.search({ mode: "id", type: "MOVIE", id: "123" }, requestId),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    const controller = new AbortController();
    controller.abort();
    await expect(
      t.service.search(
        { mode: "id", type: "MOVIE", id: "123" },
        requestId,
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(t.providers.lookup).not.toHaveBeenCalled();
  });
  it("source evidence is actor-bound, expires and cannot be tampered with", () => {
    let time = 1000;
    const summary = setup().summary,
      source = createDiscoverySource(
        () => "s".repeat(32),
        () => time,
      ),
      issued = source.issue(summary, "staff");
    expect(source.verify(issued, "staff")).toEqual(summary);
    expect(() => source.verify(issued, "other-staff")).toThrow();
    expect(() => source.verify(issued.slice(0, -2) + "xx", "staff")).toThrow();
    expect(issued).not.toContain("s".repeat(32));
    time += 16 * 60 * 1000;
    expect(() => source.verify(issued, "staff")).toThrow();
  });
});

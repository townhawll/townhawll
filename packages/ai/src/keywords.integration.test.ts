import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { editorialField } from "@townhawll/content/editorial";
import { createEditorialRepository } from "@townhawll/content/editorial-repository";
import { createEditorialService } from "@townhawll/content/editorial-server";
import { handoff } from "../../content/src/editorial/fixtures.ts";
import { fixtureTitleWhere, staffFixture } from "../../content/src/fixtures.ts";
import { createEditorialEnrichmentService } from "./editorial.ts";
import { createEnrichmentProcessor } from "./background.ts";
import { keywordEvidence } from "./keyword-enrichment.ts";
import { titleEvidence } from "./title-enrichment.ts";
import { keywordsTask, resolveEnrichmentTask } from "./tasks.ts";
import { createEnrichmentService } from "./service.ts";
import type { Database } from "./repository.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Keyword tests require an isolated local *_test database.");
}
const configuration = loadGroqEnvironment({
  GROQ_CREDENTIALS_JSON: JSON.stringify([
    {
      id: "keyword-test",
      organizationId: "keyword-test",
      apiKey: "gsk_" + "a".repeat(35),
    },
  ]),
});
let db: Database, drafts: ReturnType<typeof createEditorialRepository>;
const rateLimit = () =>
  Promise.resolve({ allowed: true, remaining: 10, retryAfterSeconds: 0 });
const cooldowns = {
  read: (scopes: readonly string[]) => Promise.resolve(scopes.map(() => null)),
  extend: () => Promise.resolve(),
};
describe.skipIf(!enabled)("durable keyword generation and review", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    drafts = createEditorialRepository(db);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  async function fixture(type: "MOVIE" | "SERIES" | "GAME" = "MOVIE") {
    const user = await db.user.create({
      data: {
        email: `keyword-${randomUUID()}@example.test`,
        emailVerified: new Date(),
        staffRoleAssignments: { create: { role: "CONTENT_EDITOR" } },
      },
    });
    const staff = staffFixture(user.id, ["CONTENT_EDITOR"]),
      candidate = handoff(type, String(randomInt(1000000, 2000000000)));
    candidate.candidate.title.overview = editorialField(
      type === "GAME"
        ? "An open-world sandbox lets players craft tools and build a base."
        : type === "SERIES"
          ? "A limited series follows an undercover spy investigating an organized crime syndicate."
          : "An undercover spy and a trusted friend infiltrate an organized crime syndicate to expose its mafia leaders.",
      candidate.candidate.title.mappings[0]!,
    );
    let { draft } = await drafts.create(staff, candidate, randomUUID());
    draft = await drafts.save(
      staff,
      {
        id: draft.id,
        revision: 0,
        currentStep: 1,
        edits: {
          ...draft.document.edits,
          canonicalTaxonomy: {
            genreIds: [type === "GAME" ? "genres:adventure" : "genres:drama"],
            keywordIds: ["keywords:friendship"],
            keywordEvidence: [],
          },
        },
      },
      randomUUID(),
    );
    const service = createEditorialEnrichmentService({
      database: db,
      requireStaff: () => Promise.resolve(staff),
      configuration: () => configuration,
      rateLimit,
      publish: () => Promise.resolve(),
    });
    return { draft, staff, service, type };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  async function request(
    f: Fixture,
    task: "KEYWORDS" | "OVERVIEW_GENRES" = "KEYWORDS",
    regenerate = false,
  ) {
    const current = await drafts.get(f.staff, f.draft.id);
    return (
      await f.service.execute(
        {
          action: "generate",
          task,
          draftId: current.id,
          revision: current.revision,
          idempotencyKey: randomUUID(),
          regenerate,
        },
        randomUUID(),
      )
    ).state!;
  }
  async function process(
    f: Fixture,
    id: string,
    items?: unknown[],
    fetchOverride?: typeof fetch,
  ) {
    const current = await drafts.get(f.staff, f.draft.id),
      evidence = keywordEvidence(current.document)[0]!;
    const output = {
      version: 1,
      suggestions: items ?? [
        {
          id:
            f.type === "GAME"
              ? "keywords:crafting"
              : f.type === "SERIES"
                ? "keywords:miniseries"
                : "keywords:espionage",
          rationale:
            "The supplied description directly establishes this central feature.",
          basis: "DIRECT",
          prominence: "DEFINING",
          evidenceIds: [evidence.id],
          spoilerRisk: false,
        },
      ],
    };
    const fetch =
      fetchOverride ??
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        Response.json({
          choices: [
            {
              message: { content: JSON.stringify(output) },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 13,
            completion_tokens: 8,
            total_tokens: 21,
          },
        }),
      );
    return createEnrichmentProcessor({
      database: db,
      configuration: () => configuration,
      cooldowns,
      fetch,
    })(id);
  }
  async function decide(
    f: Fixture,
    id: string,
    keywordId: string,
    decision: "ACCEPTED" | "REJECTED" = "ACCEPTED",
    revision?: number,
  ) {
    const current = await drafts.get(f.staff, f.draft.id);
    return f.service.execute(
      {
        action: "decide",
        task: "KEYWORDS",
        draftId: current.id,
        revision: revision ?? current.revision,
        operationId: id,
        field: "keyword",
        keywordId,
        decision,
      },
      randomUUID(),
    );
  }
  it("keeps a keyword proposal available across content edits before and after generation", async () => {
    const f = await fixture(),
      requested = await request(f);
    let current = f.draft;
    const rename = async (title: string) =>
      drafts.save(
        f.staff,
        {
          id: current.id,
          revision: current.revision,
          currentStep: 3,
          edits: {
            ...current.document.edits,
            canonical: { ...current.document.edits.canonical, title },
          },
        },
        randomUUID(),
      );
    current = await rename("First editorial correction");
    expect(await process(f, requested.operationId)).toBe("completed");
    current = await rename("Final editorial correction");
    const status = await f.service.execute(
      { action: "status", task: "KEYWORDS", draftId: current.id },
      randomUUID(),
    );
    expect(status.state).toMatchObject({
      actionable: true,
      stale: false,
    });
    const accepted = await decide(
      f,
      requested.operationId,
      "keywords:espionage",
    );
    expect(accepted.draft?.document.edits.canonical.title).toBe(
      "Final editorial correction",
    );
    expect(
      accepted.draft?.document.edits.canonicalTaxonomy?.keywordIds,
    ).toEqual(["keywords:friendship", "keywords:espionage"]);
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "persists and accepts %s keywords without changing manual genres, keywords or catalogue rows",
    async (type) => {
      const f = await fixture(type),
        state = await request(f);
      expect(await process(f, state.operationId)).toBe("completed");
      const latest = (
        await f.service.execute(
          { action: "status", task: "KEYWORDS", draftId: f.draft.id },
          randomUUID(),
        )
      ).state!;
      expect(latest).toMatchObject({ actionable: true, status: "COMPLETED" });
      expect(
        (await drafts.get(f.staff, f.draft.id)).document.edits.canonicalTaxonomy
          ?.keywordIds,
      ).toEqual(["keywords:friendship"]);
      const id = latest.keywordProposal!.suggestions[0]!.id;
      await decide(f, state.operationId, id);
      const resumed = await drafts.get(f.staff, f.draft.id);
      expect(resumed.document.edits.canonicalTaxonomy?.keywordIds).toEqual([
        "keywords:friendship",
        id,
      ]);
      expect(resumed.document.edits.canonicalTaxonomy?.genreIds).toEqual(
        f.draft.document.edits.canonicalTaxonomy!.genreIds,
      );
      expect(resumed.document.source).toEqual(f.draft.document.source);
      expect(
        await db.title.count({
          where: fixtureTitleWhere(resumed.document.source.title),
        }),
      ).toBe(0);
      expect(
        await db.adminAuditEvent.count({
          where: { action: "ai.proposal.reviewed", actorId: f.staff.userId },
        }),
      ).toBe(1);
      expect(
        await db.aiProviderAttempt.findFirst({
          where: { operationId: state.operationId },
        }),
      ).toMatchObject({
        status: "SUCCEEDED",
        inputTokens: 13,
        outputTokens: 8,
        totalTokens: 21,
      });
    },
  );
  it("imports a mixed editorial draft with accepted, edited and rejected enrichment", async () => {
    const f = await fixture();
    const requestState = await request(f);
    const overview = await request(f, "OVERVIEW_GENRES");
    const reference = titleEvidence(f.draft.document).evidence.find(
      ({ kind }) => kind === "DESCRIPTION",
    )!.id;
    const proposalText =
      "An undercover spy and a trusted friend infiltrate a criminal organization to expose the people who run it.";
    const overviewFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                version: 1,
                overview: {
                  status: "PROPOSED",
                  text: proposalText,
                  evidenceIds: [reference],
                  diagnostics: [],
                },
                genres: {
                  suggestions: ["genres:crime", "genres:thriller"].map(
                    (id) => ({
                      id,
                      rationale:
                        "The central plot follows an undercover investigation of organized crime.",
                      evidenceIds: [reference],
                    }),
                  ),
                  diagnostics: [],
                },
              }),
            },
            finish_reason: "stop",
          },
        ],
      }),
    );
    expect(await process(f, overview.operationId, [], overviewFetch)).toBe(
      "completed",
    );
    const evidenceId = keywordEvidence(f.draft.document)[0]!.id;
    expect(
      await process(
        f,
        requestState.operationId,
        ["keywords:espionage", "keywords:gangster"].map((id) => ({
          id,
          rationale:
            "The supplied description gives this as a central element.",
          basis: "DIRECT",
          prominence: "DEFINING",
          evidenceIds: [evidenceId],
          spoilerRisk: false,
        })),
      ),
    ).toBe("completed");
    const beforeDismissal = await drafts.get(f.staff, f.draft.id);
    const dismissed = await drafts.save(
      f.staff,
      {
        id: f.draft.id,
        revision: beforeDismissal.revision,
        currentStep: 5,
        edits: {
          ...beforeDismissal.document.edits,
          dismissedFranchiseLeads: ["franchise:unverified group"],
        },
      },
      randomUUID(),
    );
    expect(dismissed.document.edits.dismissedFranchiseLeads).toEqual([
      "franchise:unverified group",
    ]);
    await decide(f, requestState.operationId, "keywords:espionage");
    await decide(f, requestState.operationId, "keywords:gangster", "REJECTED");
    for (const decision of [
      { field: "overview", decision: "ACCEPTED" },
      { field: "genre", genreId: "genres:crime", decision: "ACCEPTED" },
      { field: "genre", genreId: "genres:thriller", decision: "REJECTED" },
    ] as const) {
      const current = await drafts.get(f.staff, f.draft.id);
      await f.service.execute(
        {
          action: "decide",
          draftId: current.id,
          revision: current.revision,
          operationId: overview.operationId,
          ...decision,
        },
        randomUUID(),
      );
    }
    const draft = await drafts.get(f.staff, f.draft.id);
    const provider = draft.document.source.title.mappings[0]!;
    expect(draft.document.edits.changes.title?.overview).toMatchObject({
      value: proposalText,
    });
    const finalText =
      "Two friends go undercover to expose the leaders of an organized crime syndicate.";
    const franchise = await db.franchise.create({
      data: { name: `Reviewed property ${randomUUID()}` },
    });
    const saved = await drafts.save(
      f.staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          changes: {
            ...draft.document.edits.changes,
            title: {
              ...draft.document.edits.changes.title,
              isAnime: editorialField(false, provider),
              overview: editorialField(finalText, provider),
            },
          },
          catalogueFranchises: [{ id: franchise.id, name: franchise.name }],
        },
      },
      randomUUID(),
    );
    const editorial = createEditorialService({
      requireStaff: () => Promise.resolve(f.staff),
      repository: drafts,
      rateLimit,
    });
    const resumed = await drafts.get(f.staff, draft.id);
    expect(resumed.document.edits.overviewSelection).toEqual({
      source: "AI",
      operationId: overview.operationId,
    });
    expect(resumed.document.edits.dismissedFranchiseLeads).toEqual([
      "franchise:unverified group",
    ]);
    const reviewed = await editorial.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(reviewed.review.errors).toEqual([]);
    const title = await editorial.submit(
      { action: "submit", id: draft.id, revision: reviewed.draft.revision },
      randomUUID(),
    );
    const canonical = await db.title.findUniqueOrThrow({
      where: { id: title.id },
      include: {
        genres: { include: { genre: true } },
        keywords: { include: { keyword: true } },
        franchises: true,
      },
    });
    expect(canonical.overview).toBe(finalText);
    expect(canonical.genres.map(({ genre }) => genre.stableId).sort()).toEqual([
      "genres:crime",
      "genres:drama",
    ]);
    expect(canonical.franchises.map(({ franchiseId }) => franchiseId)).toEqual([
      franchise.id,
    ]);
    expect(
      canonical.keywords.map((row) => row.keyword.stableId).sort(),
    ).toEqual(["keywords:espionage", "keywords:friendship"]);
  });
  it("keeps valid suggestions after individual failures and treats empty completion as reusable success", async () => {
    const f = await fixture(),
      evidence = keywordEvidence(f.draft.document)[0]!,
      state = await request(f);
    const item = {
      id: "keywords:espionage",
      rationale: "A central spy operation is explicitly described.",
      basis: "DIRECT",
      prominence: "DEFINING",
      evidenceIds: [evidence.id],
      spoilerRisk: false,
    };
    await process(f, state.operationId, [
      { ...item, id: "keywords:betrayal" },
      item,
      { ...item, id: "keywords:not-approved" },
    ]);
    const first = (
      await f.service.execute(
        { action: "status", task: "KEYWORDS", draftId: f.draft.id },
        randomUUID(),
      )
    ).state!;
    expect(first.keywordProposal!.suggestions.map((row) => row.id)).toEqual([
      "keywords:espionage",
    ]);
    expect(first.keywordProposal!.diagnostics).toHaveLength(2);
    const empty = await request(f, "KEYWORDS", true);
    await process(f, empty.operationId, []);
    const reused = await request(f);
    expect(reused.operationId).toBe(empty.operationId);
    expect(reused.keywordProposal?.suggestions).toEqual([]);
    expect(reused.status).toBe("COMPLETED");
    expect(
      await db.aiProviderAttempt.count({
        where: { operationId: empty.operationId },
      }),
    ).toBe(1);
  });
  it("allows editors to accept indirect and spoiler-flagged suggestions and resume the saved decision", async () => {
    const f = await fixture(),
      state = await request(f),
      evidence = keywordEvidence(f.draft.document)[0]!;
    await process(f, state.operationId, [
      {
        id: "keywords:redemption",
        rationale:
          "An editorial interpretation that needs the admin's judgment.",
        basis: "INTERPRETATION",
        prominence: "SUPPORTING",
        evidenceIds: [evidence.id],
        spoilerRisk: true,
      },
    ]);
    const latest = (
      await f.service.execute(
        { action: "status", task: "KEYWORDS", draftId: f.draft.id },
        randomUUID(),
      )
    ).state!;
    expect(latest.keywordProposal!.diagnostics).toEqual([]);
    expect(latest.keywordProposal!.suggestions[0]!.warnings).toEqual([
      "The AI flagged a potential spoiler; review before accepting.",
    ]);
    await decide(f, state.operationId, "keywords:redemption");
    const resumed = await drafts.get(f.staff, f.draft.id);
    expect(resumed.document.edits.canonicalTaxonomy?.keywordIds).toEqual([
      "keywords:friendship",
      "keywords:redemption",
    ]);
    expect(resumed.document.edits.aiReviews?.[0]?.keywords).toEqual([
      { id: "keywords:redemption", decision: "ACCEPTED" },
    ]);
    expect(
      await db.adminAuditEvent.count({
        where: { action: "ai.proposal.reviewed", actorId: f.staff.userId },
      }),
    ).toBe(1);
  });
  it("keeps historical diagnostics readable but requires a fresh operation under the current policy", async () => {
    const f = await fixture(),
      oldTask = { ...keywordsTask, policyVersion: "source-keywords.v1" };
    const legacy = await createEnrichmentService({
      database: db,
      requireStaff: () => Promise.resolve(f.staff),
      configuration: () => configuration,
      rateLimit,
      publish: () => Promise.resolve(),
    }).request(
      {
        draftId: f.draft.id,
        revision: f.draft.revision,
        task: "KEYWORDS",
        idempotencyKey: randomUUID(),
      },
      oldTask,
      randomUUID(),
      { workload: "KEYWORDS" },
    );
    await createEnrichmentProcessor({
      database: db,
      configuration: () => configuration,
      cooldowns,
      resolveTask: () => ({
        ...oldTask,
        validateResult: () => ({
          version: 1,
          mode: "SOURCE_SUPPORTED",
          identity: f.draft.document.source.title.identity,
          suggestions: [],
          diagnostics: [
            { id: "keywords:redemption", code: "INSUFFICIENT_SUPPORT" },
          ],
        }),
      }),
      fetch: vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({ version: 1, suggestions: [] }),
              },
              finish_reason: "stop",
            },
          ],
        }),
      ),
    })(legacy.operation.id);
    const historical = (
      await f.service.execute(
        { action: "status", task: "KEYWORDS", draftId: f.draft.id },
        randomUUID(),
      )
    ).state!;
    expect(historical).toMatchObject({
      status: "COMPLETED",
      stale: true,
      actionable: false,
    });
    expect(historical.keywordProposal!.diagnostics).toEqual([
      { id: "keywords:redemption", code: "INSUFFICIENT_SUPPORT" },
    ]);
    await expect(
      decide(f, legacy.operation.id, "keywords:redemption"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const next = await request(f);
    expect(next.operationId).not.toBe(legacy.operation.id);
    expect(
      await db.aiEnrichmentOperation.findUniqueOrThrow({
        where: { id: next.operationId },
      }),
    ).toMatchObject({ policyVersion: keywordsTask.policyVersion });
    expect(
      (
        await db.aiEnrichmentProposal.findUniqueOrThrow({
          where: { operationId: legacy.operation.id },
        })
      ).data,
    ).toMatchObject({
      diagnostics: [
        { id: "keywords:redemption", code: "INSUFFICIENT_SUPPORT" },
      ],
    });
  });
  it("preserves independent pending work and overview/genre decisions across keyword acceptance", async () => {
    const f = await fixture(),
      overview = await request(f, "OVERVIEW_GENRES"),
      keywords = await request(f);
    const reference = titleEvidence(f.draft.document).evidence.find(
      (row) => row.kind === "DESCRIPTION",
    )!.id;
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                version: 1,
                overview: {
                  status: "PROPOSED",
                  text: "An undercover investigator enters a criminal organization to uncover its leadership and expose the secrets behind its operations.",
                  evidenceIds: [reference],
                  diagnostics: [],
                },
                genres: {
                  suggestions: [
                    {
                      id: "genres:drama",
                      rationale: "A central dramatic conflict.",
                      evidenceIds: [reference],
                    },
                  ],
                  diagnostics: [],
                },
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
    await process(f, overview.operationId, [], fetch);
    let current = await drafts.get(f.staff, f.draft.id);
    await f.service.execute(
      {
        action: "decide",
        draftId: current.id,
        revision: current.revision,
        operationId: overview.operationId,
        field: "overview",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    current = await drafts.get(f.staff, f.draft.id);
    const finalText = structuredClone(
      current.document.edits.changes.title!.overview,
    );
    expect(await process(f, keywords.operationId)).toBe("completed");
    await decide(f, keywords.operationId, "keywords:espionage");
    current = await drafts.get(f.staff, f.draft.id);
    expect(current.document.edits.changes.title!.overview).toEqual(finalText);
    expect(
      (
        await f.service.execute(
          { action: "status", draftId: current.id },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ actionable: true, stale: false });
    await f.service.execute(
      {
        action: "decide",
        draftId: current.id,
        revision: current.revision,
        operationId: overview.operationId,
        field: "genre",
        genreId: "genres:drama",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(
      (await drafts.get(f.staff, f.draft.id)).document.edits.canonicalTaxonomy
        ?.keywordIds,
    ).toContain("keywords:espionage");
  });
  it("keeps a running overview current when an independent keyword is accepted", async () => {
    const f = await fixture(),
      overview = await request(f, "OVERVIEW_GENRES"),
      keywords = await request(f);
    let started!: () => void, release!: () => void;
    const began = new Promise<void>((resolve) => {
        started = resolve;
      }),
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    const evidence = titleEvidence(f.draft.document).evidence.find(
      (row) => row.kind === "DESCRIPTION",
    )!.id;
    const output = {
      version: 1,
      overview: {
        status: "PROPOSED",
        text: "An undercover spy enters a criminal organization with a trusted friend to expose the powerful leaders behind its operations.",
        evidenceIds: [evidence],
        diagnostics: [],
      },
      genres: { suggestions: [], diagnostics: [] },
    };
    const running = process(f, overview.operationId, [], async () => {
      started();
      await gate;
      return Response.json({
        choices: [
          {
            message: { content: JSON.stringify(output) },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    });
    await began;
    try {
      await process(f, keywords.operationId);
      await decide(f, keywords.operationId, "keywords:espionage");
    } finally {
      release();
    }
    expect(await running).toBe("completed");
    expect(
      (
        await f.service.execute(
          { action: "status", draftId: f.draft.id },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ status: "COMPLETED", actionable: true, stale: false });
    const failed = await request(f, "KEYWORDS", true);
    await process(
      f,
      failed.operationId,
      [],
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          Response.json({ error: { message: "Unavailable" } }, { status: 401 }),
        ),
    );
    expect(
      (
        await f.service.execute(
          { action: "status", draftId: f.draft.id },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ operationId: overview.operationId, actionable: true });
  });
  it("reuses only matching generation configuration and prompt contracts", async () => {
    const f = await fixture(),
      first = await request(f);
    await process(f, first.operationId);
    expect((await request(f)).operationId).toBe(first.operationId);
    const changed = createEditorialEnrichmentService({
      database: db,
      requireStaff: () => Promise.resolve(f.staff),
      rateLimit,
      publish: () => Promise.resolve(),
      configuration: () => ({
        ...configuration,
        settings: { ...configuration.settings, temperature: 0.7 },
      }),
    });
    const next = (
      await changed.execute(
        {
          action: "generate",
          task: "KEYWORDS",
          draftId: f.draft.id,
          revision: f.draft.revision,
          idempotencyKey: randomUUID(),
        },
        randomUUID(),
      )
    ).state!;
    expect(next.operationId).not.toBe(first.operationId);
    await db.aiEnrichmentOperation.update({
      where: { id: next.operationId },
      data: { status: "FAILED", completedAt: new Date() },
    });
    const stored = await db.aiEnrichmentOperation.findUniqueOrThrow({
      where: { id: first.operationId },
    });
    expect(
      resolveEnrichmentTask({ ...stored, policyVersion: "obsolete-policy" }),
    ).toBeNull();
    // The newest operation remains the only current generation, regardless of older success.
    expect(
      (
        await f.service.execute(
          { action: "status", task: "KEYWORDS", draftId: f.draft.id },
          randomUUID(),
        )
      ).state!.operationId,
    ).toBe(next.operationId);
  });
  it("rejects duplicate concurrent acceptance, arbitrary IDs and stale generations", async () => {
    const f = await fixture(),
      state = await request(f);
    await process(f, state.operationId);
    await expect(
      decide(f, state.operationId, "keywords:gangster"),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const revision = (await drafts.get(f.staff, f.draft.id)).revision;
    const decisions = await Promise.allSettled([
      decide(f, state.operationId, "keywords:espionage", "ACCEPTED", revision),
      decide(f, state.operationId, "keywords:espionage", "ACCEPTED", revision),
    ]);
    expect(decisions.filter((row) => row.status === "fulfilled")).toHaveLength(
      1,
    );
    const regenerated = await request(f, "KEYWORDS", true);
    await process(f, regenerated.operationId);
    await expect(
      decide(f, state.operationId, "keywords:espionage"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      (await drafts.get(f.staff, f.draft.id)).document.edits.canonicalTaxonomy
        ?.keywordIds,
    ).toEqual(["keywords:friendship", "keywords:espionage"]);
  });
  it("rejects suggestions against retired database taxonomy and current definition changes", async () => {
    const slug = `test-spy-${randomUUID()}`,
      id = `keywords:${slug}`;
    const term = await db.keyword.create({
      data: {
        name: `Test spy ${randomUUID()}`,
        slug,
        type: "KEYWORD",
        stableId: id,
        definition: "A supported spy story.",
        group: "THEME",
        status: "ACTIVE",
        mediaTypes: ["MOVIE"],
      },
    });
    const f = await fixture(),
      state = await request(f),
      evidence = keywordEvidence(f.draft.document)[0]!;
    await process(f, state.operationId, [
      {
        id,
        rationale: "The source directly describes a spy operation.",
        basis: "INTERPRETATION",
        prominence: "DEFINING",
        evidenceIds: [evidence.id],
        spoilerRisk: false,
      },
    ]);
    await db.keyword.update({
      where: { id: term.id },
      data: {
        status: "RETIRED",
        retiredAt: new Date(),
        revision: { increment: 1 },
      },
    });
    await expect(decide(f, state.operationId, id)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(
      (await drafts.get(f.staff, f.draft.id)).document.edits.canonicalTaxonomy
        ?.keywordIds,
    ).not.toContain(id);
  });
  it("enforces permissions and ownership on keyword operations", async () => {
    const f = await fixture(),
      state = await request(f);
    for (const [roles, code] of [
      [["TECHNICAL_ADMIN"], "FORBIDDEN"],
      [["CONTENT_EDITOR"], "NOT_FOUND"],
    ] as const) {
      const outsider = createEditorialEnrichmentService({
        database: db,
        requireStaff: () =>
          Promise.resolve(staffFixture("outsider", [...roles])),
        rateLimit,
        configuration: () => configuration,
      });
      await expect(
        outsider.execute(
          { action: "status", task: "KEYWORDS", draftId: f.draft.id },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code });
    }
    await process(f, state.operationId);
    await expect(
      f.service.execute(
        {
          action: "decide",
          task: "OVERVIEW_GENRES",
          draftId: f.draft.id,
          revision: f.draft.revision,
          operationId: state.operationId,
          field: "keyword",
          keywordId: "keywords:espionage",
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("rejection never removes an independently selected keyword and failed regeneration preserves selections", async () => {
    const f = await fixture(),
      state = await request(f),
      evidence = keywordEvidence(f.draft.document)[0]!;
    await process(f, state.operationId, [
      {
        id: "keywords:friendship",
        rationale: "Friends are central to the source premise.",
        basis: "INTERPRETATION",
        prominence: "SUPPORTING",
        evidenceIds: [evidence.id],
        spoilerRisk: false,
      },
    ]);
    await decide(f, state.operationId, "keywords:friendship", "REJECTED");
    const regenerated = await request(f, "KEYWORDS", true);
    await process(
      f,
      regenerated.operationId,
      [],
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          Response.json({ error: { message: "Unavailable" } }, { status: 401 }),
        ),
    );
    expect(
      (await drafts.get(f.staff, f.draft.id)).document.edits.canonicalTaxonomy
        ?.keywordIds,
    ).toEqual(["keywords:friendship"]);
    expect(
      (
        await db.aiEnrichmentOperation.findUniqueOrThrow({
          where: { id: regenerated.operationId },
        })
      ).status,
    ).toBe("FAILED");
  });
});

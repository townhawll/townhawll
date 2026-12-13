import { randomUUID, randomInt } from "node:crypto";
import {
  beforeAll,
  afterAll,
  afterEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { z } from "zod";
import type { StaffRole } from "@townhawll/db";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { createGroqClient } from "@townhawll/integrations/groq";
import { testCooldowns } from "../../integrations/src/providers/groq/fixtures.ts";
import {
  unknownGroqUsage,
  type GroqAttemptStart,
  type GroqAttemptReceipt,
} from "@townhawll/integrations/groq-contracts";
import { createEditorialRepository } from "../../content/src/editorial/repository.ts";
import {
  handoff,
  personFixture,
} from "../../content/src/editorial/fixtures.ts";
import { fixtureTitleWhere, staffFixture } from "../../content/src/fixtures.ts";
import {
  createTaxonomyRepository,
  readTaxonomy,
} from "@townhawll/content/taxonomy-repository";
import {
  createEnrichmentRepository,
  json,
  requestEnrichmentIntent,
  operationRoutingPolicy,
  type Database,
} from "./repository.ts";
import { createEnrichmentExecution } from "./execution.ts";
import { createEnrichmentService } from "./service.ts";
import { createEditorialEnrichmentService } from "./editorial.ts";
import { createEditorialEnrichmentRepository } from "./editorial-repository.ts";
import { titleEvidence } from "./title-enrichment.ts";
import { editorialField } from "@townhawll/content/editorial";
import { createEditorialService } from "@townhawll/content/editorial-server";
import type { EditorialDraft } from "@townhawll/content/editorial-contracts";
import {
  createEnrichmentProcessor,
  dispatchEnrichments,
} from "./background.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("AI tests require an isolated local *_test database.");
}
let db: Database,
  repo: ReturnType<typeof createEnrichmentRepository>,
  editorial: ReturnType<typeof createEditorialRepository>,
  execution: ReturnType<typeof createEnrichmentExecution>;
const config = loadGroqEnvironment({
  GROQ_CREDENTIALS_JSON: JSON.stringify([
    {
      id: "primary",
      apiKey: "gsk_" + "a".repeat(35),
      organizationId: "org_a",
      projectId: "production",
    },
  ]),
});
const contract = {
  id: "connectivity.v1",
  promptVersion: "connectivity.v1",
  policyVersion: "safe.v1",
  schema: z.strictObject({ marker: z.literal("valid") }),
};
const operations: string[] = [];
const rateLimit = vi.fn(() =>
  Promise.resolve({
    allowed: true,
    remaining: 19,
    retryAfterSeconds: 0,
  }),
);
async function actor(roles: StaffRole[] = ["CONTENT_EDITOR"]) {
  const user = await db.user.create({
    data: {
      email: `ai-${randomUUID()}@example.test`,
      emailVerified: new Date(),
      staffRoleAssignments: { create: roles.map((role) => ({ role })) },
    },
  });
  return staffFixture(user.id, roles);
}
async function fixture() {
  const staff = await actor();
  const candidate = handoff("MOVIE", String(randomInt(1000000, 2000000000)));
  candidate.candidate.people = [personFixture()];
  const { draft } = await editorial.create(staff, candidate, randomUUID());
  const input = {
    draftId: draft.id,
    revision: draft.revision,
    task: "OVERVIEW_GENRES" as const,
    idempotencyKey: randomUUID(),
  };
  return { staff, draft, input };
}
async function operation(input?: Awaited<ReturnType<typeof fixture>>) {
  const f = input ?? (await fixture());
  const result = await repo.request(
    f.staff,
    f.input,
    contract,
    config,
    randomUUID(),
  );
  operations.push(result.operation.id);
  return { ...f, ...result };
}
function start(model = config.settings.model): GroqAttemptStart {
  return {
    id: randomUUID(),
    sequence: 1,
    provider: "GROQ",
    model,
    credentialId: "primary",
    organizationId: "org_a",
    projectId: "production",
    requestId: randomUUID(),
    startedAt: new Date().toISOString(),
  };
}
function receipt(a: GroqAttemptStart): GroqAttemptReceipt {
  return {
    ...a,
    finishedAt: new Date().toISOString(),
    durationMs: 1,
    status: "SUCCEEDED",
    errorCode: null,
    retryable: false,
    retryAfterMs: null,
    httpStatus: 200,
    providerRequestId: "request-123",
    outcomeUncertain: false,
    cooldown: null,
    usage: {
      inputTokens: 10,
      outputTokens: 6,
      totalTokens: 16,
      reasoningTokens: 4,
      cachedInputTokens: 3,
    },
  };
}
async function running(input?: Awaited<ReturnType<typeof operation>>) {
  const f = input ?? (await operation());
  const lease = (await execution.claim(f.operation.id))!;
  const a = start();
  await execution.beginAttempt(lease, a);
  await execution.recordReceipt(lease, receipt(a));
  return { ...f, lease, attempt: a };
}

describe.skipIf(!enabled)("durable PostgreSQL enrichment foundation", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
    repo = createEnrichmentRepository(db);
    editorial = createEditorialRepository(db);
    execution = createEnrichmentExecution(
      db,
      {
        serviceId: "test-enrichment-worker",
      },
      { credentials: () => config.credentials },
    );
  });
  afterEach(async () => {
    if (operations.length)
      await db.aiEnrichmentOperation.updateMany({
        where: {
          id: { in: operations },
          status: { in: ["PENDING", "RUNNING"] },
        },
        data: {
          status: "CANCELLED",
          completedAt: new Date(),
          leaseExpiresAt: null,
        },
      });
    operations.length = 0;
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  async function editorialGeneration(
    type: "MOVIE" | "SERIES" | "GAME" = "MOVIE",
    person?: ReturnType<typeof personFixture>,
  ) {
    const staff = await actor(),
      candidate = handoff(type, String(randomInt(1000000, 2000000000)));
    candidate.candidate.title.overview = editorialField(
      "An investigator enters a secluded community to search for a missing person, confronting residents determined to protect secrets that complicate the search.",
      candidate.candidate.title.mappings[0]!,
    );
    if (person) candidate.candidate.people = [person];
    const { draft } = await editorial.create(staff, candidate, randomUUID());
    const service = createEditorialEnrichmentService({
      database: db,
      requireStaff: () => Promise.resolve(staff),
      configuration: () => config,
      rateLimit,
      publish: () => Promise.resolve(),
    });
    async function generate(
      current: EditorialDraft,
      genreId = type === "GAME" ? "genres:adventure" : "genres:drama",
      beforeProcessing?: () => Promise<void>,
    ) {
      const result = await service.execute(
        {
          action: "generate",
          draftId: draft.id,
          revision: current.revision,
          idempotencyKey: randomUUID(),
          regenerate: true,
        },
        randomUUID(),
      );
      const id = result.state!.operationId;
      operations.push(id);
      await beforeProcessing?.();
      const evidence = titleEvidence(current.document).evidence.find(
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
                    text: "A search for a missing person draws an investigator into a secluded community whose closely guarded secrets stand in the way of answers.",
                    evidenceIds: [evidence],
                    diagnostics: [],
                  },
                  genres: {
                    suggestions: [
                      {
                        id: genreId,
                        rationale: "The central conflict supports this genre.",
                        evidenceIds: [evidence],
                      },
                    ],
                    diagnostics: [],
                  },
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 10,
            total_tokens: 30,
            completion_tokens_details: { reasoning_tokens: 4 },
          },
        }),
      );
      const process = createEnrichmentProcessor({
        database: db,
        configuration: () => config,
        cooldowns: testCooldowns(),
        fetch,
      });
      expect(await process(id)).toBe("completed");
      expect(fetch).toHaveBeenCalledTimes(1);
      return id;
    }
    return { staff, draft, service, generate };
  }
  it("keeps the original overview proposal available after edits made during generation", async () => {
    const person = personFixture(String(randomInt(1000000, 2000000000)));
    const f = await editorialGeneration("MOVIE", person);
    const reviewService = createEditorialService({
      repository: editorial,
      requireStaff: () => Promise.resolve(f.staff),
      fetchPerson: () =>
        Promise.resolve({ ...person, detailStatus: "AVAILABLE" }),
      rateLimit,
    });
    const loadPerson = (revision: number) =>
      reviewService.person(
        {
          action: "person",
          id: f.draft.id,
          revision,
          identity: person.identity,
        },
        randomUUID(),
      );
    const id = await f.generate(f.draft, undefined, async () => {
      const saved = await editorial.save(
        f.staff,
        {
          id: f.draft.id,
          revision: f.draft.revision,
          currentStep: 3,
          edits: {
            ...f.draft.document.edits,
            changes: {
              title: {
                isAnime: editorialField(
                  false,
                  f.draft.document.source.title.mappings[0]!,
                ),
              },
            },
          },
        },
        randomUUID(),
      );
      // Person updates increment the draft revision independently of ordinary saves.
      await loadPerson(saved.revision);
    });
    const generated = await editorial.get(f.staff, f.draft.id);
    const current = await loadPerson(generated.revision);
    const input = { id: current.id, revision: current.revision };
    const unresolved = await reviewService.review(
      { ...input, action: "review" },
      randomUUID(),
    );
    expect(unresolved.review.errors.map(({ code }) => code)).toContain(
      "OVERVIEW_SELECTION_REQUIRED",
    );
    await expect(
      reviewService.submit({ ...input, action: "submit" }, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_READY" });
    expect(
      (
        await f.service.execute(
          { action: "status", draftId: current.id },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ operationId: id, stale: false, actionable: true });
    const accepted = await f.service.execute(
      {
        action: "decide",
        draftId: current.id,
        revision: current.revision,
        operationId: id,
        field: "overview",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(accepted.draft?.document.edits).toMatchObject({
      overviewSelection: { source: "AI", operationId: id },
      changes: { title: { isAnime: { state: "known", value: false } } },
    });
    const reviewed = await reviewService.review(
      {
        action: "review",
        id: current.id,
        revision: accepted.draft!.revision,
      },
      randomUUID(),
    );
    expect(reviewed.review.ready).toBe(true);
    expect(
      (
        await f.service.execute(
          {
            action: "status",
            draftId: current.id,
          },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ operationId: id, stale: false, actionable: true });
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "generates a %s proposal in the background without approving or editing the draft",
    async (type) => {
      const f = await editorialGeneration(type),
        id = await f.generate(f.draft);
      const state = (
        await f.service.execute(
          { action: "status", draftId: f.draft.id },
          randomUUID(),
        )
      ).state;
      expect(state).toMatchObject({
        operationId: id,
        status: "COMPLETED",
        actionable: true,
      });
      expect(state!.proposal!.overview.text).not.toBeNull();
      expect((await editorial.get(f.staff, f.draft.id)).document).toEqual(
        f.draft.document,
      );
      expect(
        await db.title.count({
          where: fixtureTitleWhere(f.draft.document.source.title),
        }),
      ).toBe(0);
    },
  );
  it("keeps completed overview and genre suggestions actionable across draft saves", async () => {
    const f = await editorialGeneration(),
      id = await f.generate(f.draft);
    const saved = await editorial.save(
      f.staff,
      {
        id: f.draft.id,
        revision: f.draft.revision,
        currentStep: 3,
        edits: {
          ...f.draft.document.edits,
          visitedSteps: [1, 2, 3],
          completedSteps: [1, 2],
        },
      },
      randomUUID(),
    );
    expect(saved.revision).toBe(f.draft.revision + 1);
    const state = (
      await f.service.execute(
        { action: "status", draftId: saved.id },
        randomUUID(),
      )
    ).state;
    expect(state).toMatchObject({ actionable: true, stale: false });
    expect(
      await db.aiEnrichmentProposal.findUnique({ where: { operationId: id } }),
    ).toMatchObject({ status: "PENDING" });
    const accepted = await f.service.execute(
      {
        action: "decide",
        draftId: saved.id,
        revision: saved.revision,
        operationId: id,
        field: "genre",
        genreId: "genres:drama",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(
      accepted.draft!.document.edits.canonicalTaxonomy?.genreIds,
    ).toContain("genres:drama");
    expect(accepted.draft!.document.edits.visitedSteps).toEqual([1, 2, 3]);
    const edited = await editorial.save(
      f.staff,
      {
        id: saved.id,
        revision: accepted.draft!.revision,
        currentStep: 3,
        edits: {
          ...accepted.draft!.document.edits,
          canonical: {
            ...saved.document.edits.canonical,
            title: "A changed title",
          },
        },
      },
      randomUUID(),
    );
    expect(
      (
        await f.service.execute(
          { action: "status", draftId: edited.id },
          randomUUID(),
        )
      ).state,
    ).toMatchObject({ operationId: id, actionable: true, stale: false });
    expect(edited.document.edits.overviewSelection).toBeNull();
  });
  it("accepts individual persisted suggestions with revision chaining and atomic audit", async () => {
    const f = await editorialGeneration(),
      id = await f.generate(f.draft);
    const first = await f.service.execute(
      {
        action: "decide",
        draftId: f.draft.id,
        revision: f.draft.revision,
        operationId: id,
        field: "genre",
        genreId: "genres:drama",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(first.draft!.document.edits.canonicalTaxonomy!.genreIds).toEqual([
      "genres:drama",
    ]);
    expect(first.draft!.document.edits.overviewSelection).toBeNull();
    expect(first.state!.actionable).toBe(true);
    const accepted = await f.service.execute(
      {
        action: "decide",
        draftId: f.draft.id,
        revision: first.draft!.revision,
        operationId: id,
        field: "overview",
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(accepted.draft!.document.edits.overviewSelection).toEqual({
      source: "AI",
      operationId: id,
    });
    expect((await editorial.get(f.staff, f.draft.id)).document.edits).toEqual(
      accepted.draft!.document.edits,
    );
    expect(
      await db.aiEnrichmentProposal.findUnique({ where: { operationId: id } }),
    ).toMatchObject({ status: "ACCEPTED" });
    expect(
      await db.adminAuditEvent.count({
        where: {
          action: "ai.proposal.reviewed",
          targetId: (
            await db.aiEnrichmentProposal.findUniqueOrThrow({
              where: { operationId: id },
            })
          ).id,
        },
      }),
    ).toBe(2);
  });
  it("preserves custom overview and existing keyword decisions through generation and requires explicit replacement", async () => {
    const f = await editorialGeneration();
    const edits = structuredClone(f.draft.document.edits);
    edits.overviewSelection = { source: "CUSTOM", operationId: null };
    edits.changes.title = {
      overview: editorialField(
        "An editor's independently written final description, preserved across every generation and refresh.",
        f.draft.document.source.title.mappings[0]!,
      ),
    };
    edits.canonicalTaxonomy = {
      genreIds: [],
      keywordIds: ["keywords:survival"],
      keywordEvidence: [],
    };
    const saved = await editorial.save(
      f.staff,
      { id: f.draft.id, revision: f.draft.revision, currentStep: 1, edits },
      randomUUID(),
    );
    const id = await f.generate(saved);
    expect((await editorial.get(f.staff, f.draft.id)).document.edits).toEqual(
      saved.document.edits,
    );
    await expect(
      f.service.execute(
        {
          action: "decide",
          draftId: f.draft.id,
          revision: saved.revision,
          operationId: id,
          field: "overview",
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const accepted = await f.service.execute(
      {
        action: "decide",
        draftId: f.draft.id,
        revision: saved.revision,
        operationId: id,
        field: "overview",
        decision: "ACCEPTED",
        replaceOverview: true,
      },
      randomUUID(),
    );
    expect(
      accepted.draft!.document.edits.canonicalTaxonomy!.keywordIds,
    ).toEqual(["keywords:survival"]);
    expect(accepted.draft!.document.source).toEqual(saved.document.source);
    const manual = structuredClone(accepted.draft!.document.edits);
    manual.changes.title!.overview = editorialField(
      "The final overview was revised by an editor after accepting the AI text and must remain unchanged.",
      f.draft.document.source.title.mappings[0]!,
    );
    const changed = await editorial.save(
      f.staff,
      {
        id: f.draft.id,
        revision: accepted.draft!.revision,
        currentStep: 1,
        edits: manual,
      },
      randomUUID(),
    );
    await f.generate(changed);
    expect(
      (await editorial.get(f.staff, f.draft.id)).document.edits.changes.title!
        .overview,
    ).toEqual(manual.changes.title!.overview);
  });
  it("rejects stale revisions and concurrent acceptance instead of losing newer editorial changes", async () => {
    const f = await editorialGeneration(),
      id = await f.generate(f.draft);
    const input = {
      action: "decide",
      draftId: f.draft.id,
      revision: f.draft.revision,
      operationId: id,
      field: "overview",
      decision: "ACCEPTED",
    };
    const results = await Promise.allSettled([
      f.service.execute(input, randomUUID()),
      f.service.execute(input, randomUUID()),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "CONFLICT" } });
    expect((await editorial.get(f.staff, f.draft.id)).revision).toBe(1);
  });
  it("prevents forged AI selections in ordinary draft saves and rolls approval back on audit failure", async () => {
    const f = await editorialGeneration(),
      id = await f.generate(f.draft),
      edits = structuredClone(f.draft.document.edits);
    edits.overviewSelection = { source: "AI", operationId: id };
    await expect(
      editorial.save(
        f.staff,
        { id: f.draft.id, revision: 0, currentStep: 1, edits },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      f.service.execute(
        {
          action: "decide",
          draftId: f.draft.id,
          revision: 0,
          operationId: id,
          field: "overview",
          decision: "ACCEPTED",
        },
        "invalid request id",
      ),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect((await editorial.get(f.staff, f.draft.id)).revision).toBe(0);
    expect(
      await db.aiEnrichmentProposal.findUnique({ where: { operationId: id } }),
    ).toMatchObject({ status: "PENDING" });
  });
  it("requires editorial AI permission and ownership for polling and acceptance", async () => {
    const f = await editorialGeneration();
    for (const staff of [await actor(["TECHNICAL_ADMIN"]), await actor()]) {
      const service = createEditorialEnrichmentService({
        database: db,
        requireStaff: () => Promise.resolve(staff),
        rateLimit,
      });
      await expect(
        service.execute(
          { action: "status", draftId: f.draft.id },
          randomUUID(),
        ),
      ).rejects.toMatchObject({
        code: staff.roles.includes("TECHNICAL_ADMIN")
          ? "FORBIDDEN"
          : "NOT_FOUND",
      });
    }
    expect(
      await createEditorialEnrichmentRepository(db).latest(f.staff, f.draft.id),
    ).toBeNull();
  });
  it("reuses completed compatible work on resume and rejects an older proposal after regeneration", async () => {
    const f = await editorialGeneration(),
      first = await f.generate(f.draft);
    const reused = await f.service.execute(
      {
        action: "generate",
        draftId: f.draft.id,
        revision: f.draft.revision,
        idempotencyKey: randomUUID(),
      },
      randomUUID(),
    );
    expect(reused.state!.operationId).toBe(first);
    expect(
      await db.aiEnrichmentOperation.count({ where: { draftId: f.draft.id } }),
    ).toBe(1);
    const second = await f.generate(f.draft);
    expect(second).not.toBe(first);
    await expect(
      f.service.execute(
        {
          action: "decide",
          draftId: f.draft.id,
          revision: 0,
          operationId: first,
          field: "overview",
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      (await editorial.get(f.staff, f.draft.id)).document.edits
        .overviewSelection,
    ).toBeNull();
  });
  it("revalidates retired genres and the current taxonomy at acceptance", async () => {
    const slug = `editorial-${randomUUID()}`,
      genre = await db.genre.create({
        data: {
          slug,
          stableId: `genres:${slug}`,
          name: `Editorial genre ${randomUUID()}`,
          status: "ACTIVE",
          mediaTypes: ["MOVIE"],
        },
      });
    const f = await editorialGeneration(),
      id = await f.generate(f.draft, genre.stableId!);
    await db.genre.update({
      where: { id: genre.id },
      data: {
        status: "RETIRED",
        retiredAt: new Date(),
        revision: { increment: 1 },
      },
    });
    const state = await createEditorialEnrichmentRepository(db).latest(
      f.staff,
      f.draft.id,
    );
    expect(state!.actionable).toBe(false);
    await expect(
      f.service.execute(
        {
          action: "decide",
          draftId: f.draft.id,
          revision: 0,
          operationId: id,
          field: "genre",
          genreId: genre.stableId,
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      (await editorial.get(f.staff, f.draft.id)).document.edits
        .canonicalTaxonomy!.genreIds,
    ).toEqual([]);
  });
  it("rejects suggestions without clearing independent provider text, manual genres or keywords", async () => {
    const f = await editorialGeneration(),
      edits = structuredClone(f.draft.document.edits);
    edits.overviewSelection = { source: "PROVIDER", operationId: null };
    edits.changes.title = { overview: f.draft.document.source.title.overview };
    edits.canonicalTaxonomy = {
      genreIds: ["genres:comedy"],
      keywordIds: ["keywords:survival"],
      keywordEvidence: [],
    };
    const saved = await editorial.save(
        f.staff,
        { id: f.draft.id, revision: 0, currentStep: 1, edits },
        randomUUID(),
      ),
      id = await f.generate(saved);
    const first = await f.service.execute(
      {
        action: "decide",
        draftId: f.draft.id,
        revision: saved.revision,
        operationId: id,
        field: "overview",
        decision: "REJECTED",
      },
      randomUUID(),
    );
    const second = await f.service.execute(
      {
        action: "decide",
        draftId: f.draft.id,
        revision: first.draft!.revision,
        operationId: id,
        field: "genre",
        genreId: "genres:drama",
        decision: "REJECTED",
      },
      randomUUID(),
    );
    expect(second.draft!.document.edits.changes.title!.overview).toEqual(
      edits.changes.title.overview,
    );
    expect(second.draft!.document.edits.canonicalTaxonomy).toEqual(
      edits.canonicalTaxonomy,
    );
    expect(
      await db.aiEnrichmentProposal.findUnique({ where: { operationId: id } }),
    ).toMatchObject({ status: "REJECTED" });
  });

  function processor(
    fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        choices: [
          { message: { content: '{"marker":"valid"}' }, finish_reason: "stop" },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 6,
          total_tokens: 16,
          completion_tokens_details: { reasoning_tokens: 4 },
        },
      }),
    ),
  ) {
    return {
      fetch,
      run: createEnrichmentProcessor({
        database: db,
        configuration: () => config,
        cooldowns: testCooldowns(),
        fetch,
        resolveTask: () => ({
          ...contract,
          task: "OVERVIEW_GENRES",
          messages: () => [
            { role: "user", content: "Return the valid marker." },
          ],
        }),
      }),
    };
  }
  it("processes concurrent and repeated deliveries once, retaining usage and one proposal without editing content", async () => {
    const f = await operation(),
      p = processor();
    expect(
      await Promise.all([p.run(f.operation.id), p.run(f.operation.id)]),
    ).toEqual(expect.arrayContaining(["completed", "skipped"]));
    expect(await p.run(f.operation.id)).toBe("skipped");
    expect(p.fetch).toHaveBeenCalledTimes(1);
    expect(
      await db.aiEnrichmentProposal.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(1);
    expect(
      await db.aiProviderAttempt.findFirst({
        where: { operationId: f.operation.id },
      }),
    ).toMatchObject({
      credentialId: "primary",
      organizationId: "org_a",
      projectId: "production",
      status: "SUCCEEDED",
      inputTokens: 10,
      outputTokens: 6,
      totalTokens: 16,
      reasoningTokens: 4,
    });
    expect((await editorial.get(f.staff, f.draft.id)).document).toEqual(
      f.draft.document,
    );
    expect(
      await db.title.count({
        where: fixtureTitleWhere(f.draft.document.source.title),
      }),
    ).toBe(0);
  });
  it("recovers committed dispatch intent after publishing fails and safely republishes an uncertain send", async () => {
    const f = await operation(),
      failed = vi
        .fn<() => Promise<void>>()
        .mockRejectedValue(new Error("unavailable"));
    expect(
      await dispatchEnrichments(db, failed, { operationId: f.operation.id }),
    ).toEqual({ claimed: 1, published: 0 });
    expect(await execution.claimDispatch(1, 30000, f.operation.id)).toEqual([]);
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { nextDispatchAt: new Date(0) },
    });
    const sent = vi.fn(async () => {});
    expect(
      await dispatchEnrichments(db, sent, { operationId: f.operation.id }),
    ).toEqual({ claimed: 1, published: 1 });
    expect(sent).toHaveBeenCalledWith({
      version: 1,
      operationId: f.operation.id,
    });
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { publishedAt: new Date(0) },
    });
    expect(
      await dispatchEnrichments(db, sent, { operationId: f.operation.id }),
    ).toEqual({ claimed: 1, published: 1 });
    const p = processor();
    await p.run(f.operation.id);
    await p.run(f.operation.id);
    expect(p.fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["cancelled", "discarded", "stale"])(
    "skips %s work before making a provider request",
    async (kind) => {
      const f = await operation(),
        p = processor();
      if (kind === "cancelled")
        await repo.cancel(
          f.staff,
          f.operation.id,
          randomUUID(),
          "Cancelled by editor",
        );
      else if (kind === "discarded")
        await editorial.transition(
          f.staff,
          f.draft.id,
          f.draft.revision,
          "DISCARDED",
          randomUUID(),
          "Discarded by editor",
        );
      else
        await db.editorialImportDraft.update({
          where: { id: f.draft.id },
          data: { revision: { increment: 1 } },
        });
      expect(await p.run(f.operation.id)).toBe("skipped");
      expect(p.fetch).not.toHaveBeenCalled();
    },
  );
  it("defers an exhausted organization without sleeping or calling it again before the due time", async () => {
    const f = await operation(),
      p = processor(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValue(
            Response.json(
              { error: { message: "rate limited" } },
              { status: 429, headers: { "retry-after": "120" } },
            ),
          ),
      );
    expect(await p.run(f.operation.id)).toBe("deferred");
    expect(await p.run(f.operation.id)).toBe("skipped");
    expect(p.fetch).toHaveBeenCalledTimes(1);
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({
      status: "RUNNING",
      leaseToken: null,
      dispatchStatus: "PENDING",
      failureRetryable: true,
    });
    expect(
      await db.aiProviderAttempt.findFirst({
        where: { operationId: f.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", httpStatus: 429, totalTokens: null });
  });
  it("schedules credential unavailability without creating a provider attempt", async () => {
    const f = await operation(),
      fetch = vi.fn<typeof globalThis.fetch>();
    const run = createEnrichmentProcessor({
      database: db,
      configuration: () => config,
      cooldowns: {
        read: (scopes) => Promise.resolve(scopes.map(() => Date.now() + 60000)),
        extend: async () => {},
      },
      fetch,
      resolveTask: () => ({
        ...contract,
        task: "OVERVIEW_GENRES",
        messages: () => [{ role: "user", content: "Return valid marker." }],
      }),
    });
    expect(await run(f.operation.id)).toBe("deferred");
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await db.aiProviderAttempt.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(0);
  });
  it("stores malformed model output as terminal without bouncing across credentials", async () => {
    const f = await operation(),
      p = processor(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          Response.json({
            choices: [
              {
                message: { content: '{"marker":"wrong"}' },
                finish_reason: "stop",
              },
            ],
          }),
        ),
      );
    expect(await p.run(f.operation.id)).toBe("failed");
    expect(await p.run(f.operation.id)).toBe("skipped");
    expect(p.fetch).toHaveBeenCalledTimes(1);
    expect(
      await db.aiEnrichmentProposal.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(0);
  });
  it("does not rebill an interrupted provider attempt", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!,
      p = processor();
    await execution.beginAttempt(lease, start());
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseExpiresAt: new Date(0) },
    });
    expect(await p.run(f.operation.id)).toBe("skipped");
    expect(p.fetch).not.toHaveBeenCalled();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", lastErrorCode: "UNCERTAIN_EXECUTION" });
  });
  it("bounds dispatch and execution recovery rather than retrying forever", async () => {
    const f = await operation();
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { dispatchCount: 20 },
    });
    expect(await execution.claimDispatch(1, 30000, f.operation.id)).toEqual([]);
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", lastErrorCode: "DISPATCH_EXHAUSTED" });
    const second = await operation();
    await db.aiEnrichmentOperation.update({
      where: { id: second.operation.id },
      data: { leaseEpoch: 8 },
    });
    expect(await execution.claim(second.operation.id)).toBeNull();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: second.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", lastErrorCode: "DELIVERY_EXHAUSTED" });
  });
  it("does not let overlapping recovery sweeps steal a fresh dispatch claim for an expired execution", async () => {
    const f = await operation();
    await execution.claim(f.operation.id);
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseExpiresAt: new Date(0) },
    });
    const results = await Promise.all([
      execution.claimDispatch(1, 30000, f.operation.id),
      execution.claimDispatch(1, 30000, f.operation.id),
    ]);
    expect(results.flat()).toHaveLength(1);
  });
  it("reports a terminal retry budget accurately instead of claiming it was deferred", async () => {
    const f = await operation();
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseEpoch: 7 },
    });
    const fetch = vi.fn<typeof globalThis.fetch>();
    const run = createEnrichmentProcessor({
      database: db,
      configuration: () => config,
      fetch,
      cooldowns: {
        read: (scopes) => Promise.resolve(scopes.map(() => Date.now() + 60000)),
        extend: async () => {},
      },
      resolveTask: () => ({
        ...contract,
        task: "OVERVIEW_GENRES",
        messages: () => [{ role: "user", content: "Return valid marker." }],
      }),
    });
    expect(await run(f.operation.id)).toBe("failed");
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({
      status: "FAILED",
      lastErrorCode: "DELIVERY_EXHAUSTED",
      leaseToken: null,
    });
  });

  it("creates a durable draft-linked intent with dynamic taxonomy and atomic audit, without changing draft or Title", async () => {
    const f = await fixture();
    const result = await operation(f);
    expect(result.operation).toMatchObject({
      draftId: f.draft.id,
      status: "PENDING",
      dispatchStatus: "PENDING",
      attemptCount: 0,
      targetKey: `TMDB:movie:${f.draft.document.source.title.identity.id}`,
      requestedCredentialId: null,
      taxonomyVersion: (await readTaxonomy(db)).version,
    });
    expect(JSON.stringify(result.operation)).not.toContain("gsk_");
    expect(result.operation.taxonomySnapshot).toHaveProperty("terms");
    expect(
      await db.adminAuditEvent.findFirst({
        where: {
          action: "ai.enrichment.requested",
          targetId: result.operation.id,
        },
      }),
    ).toMatchObject({ actorId: f.staff.userId, result: "SUCCESS" });
    expect((await editorial.get(f.staff, f.draft.id)).document).toEqual(
      f.draft.document,
    );
    expect(
      await db.title.count({
        where: fixtureTitleWhere(f.draft.document.source.title),
      }),
    ).toBe(0);
  });
  it("replays actor-scoped idempotent requests and rejects conflicting key reuse", async () => {
    const f = await operation();
    const replay = await repo.request(
      f.staff,
      f.input,
      contract,
      config,
      randomUUID(),
    );
    expect(replay.replayed).toBe(true);
    expect(replay.operation.id).toBe(f.operation.id);
    await expect(
      repo.request(
        f.staff,
        { ...f.input, task: "KEYWORDS" },
        contract,
        config,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: f.operation.id, action: "ai.enrichment.requested" },
      }),
    ).toBe(1);
  });
  it("serializes duplicate creation across concurrent requests and admins", async () => {
    const f = await fixture();
    const results = await Promise.all([
      repo.request(f.staff, f.input, contract, config, randomUUID()),
      repo.request(f.staff, f.input, contract, config, randomUUID()),
    ]);
    operations.push(results[0].operation.id);
    expect(new Set(results.map((r) => r.operation.id)).size).toBe(1);
    const admin = await actor(["ADMIN"]);
    await expect(
      repo.request(
        admin,
        { ...f.input, idempotencyKey: randomUUID() },
        contract,
        config,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "ACTIVE_OPERATION" });
    expect(
      await db.aiEnrichmentOperation.count({ where: { draftId: f.draft.id } }),
    ).toBe(1);
  });
  it("replays the original request after a draft edit without approving or regenerating stale work", async () => {
    const f = await operation();
    await editorial.save(
      f.staff,
      {
        id: f.draft.id,
        revision: f.draft.revision,
        currentStep: 2,
        edits: f.draft.document.edits,
      },
      randomUUID(),
    );
    const replay = await repo.request(
      f.staff,
      f.input,
      contract,
      config,
      randomUUID(),
    );
    expect(replay).toMatchObject({
      replayed: true,
      operation: { id: f.operation.id },
    });
    await expect(
      repo.request(
        f.staff,
        { ...f.input, revision: f.input.revision + 1 },
        contract,
        config,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await execution.claim(f.operation.id)).toBeNull();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", lastErrorCode: "STALE_INPUT" });
    expect(
      await db.aiProviderAttempt.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(0);
  });
  it("enforces ownership, task targets and editorial/technical permission separation", async () => {
    const f = await fixture();
    await expect(
      repo.request(await actor(), f.input, contract, config, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      repo.request(
        await actor(["TECHNICAL_ADMIN"]),
        f.input,
        contract,
        config,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      repo.request(
        f.staff,
        {
          ...f.input,
          task: "BIOGRAPHY_RESEARCH",
          personIdentity: { provider: "TMDB", entity: "person", id: "999" },
        },
        contract,
        config,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const person = await repo.request(
      f.staff,
      {
        ...f.input,
        task: "BIOGRAPHY_RESEARCH",
        personIdentity: { provider: "TMDB", entity: "person", id: "1234" },
      },
      contract,
      config,
      randomUUID(),
    );
    operations.push(person.operation.id);
    expect(person.operation.targetKey).toBe("TMDB:person:1234");
    expect(person.operation.taxonomyVersion).toBeNull();
  });
  it("lets exactly one worker claim work and fences an expired lease without a prior attempt", async () => {
    const f = await operation();
    const claims = await Promise.all([
      execution.claim(f.operation.id),
      execution.claim(f.operation.id),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const previous = claims.find((r) => r !== null)!;
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) },
    });
    const next = (await execution.claim(f.operation.id))!;
    expect(next.epoch).toBe(previous.epoch + 1);
    await expect(
      execution.beginAttempt(previous, start()),
    ).rejects.toMatchObject({ code: "LEASE_LOST" });
    await execution.renew(next);
  });
  it("does not rebill automatically after a lost request outcome; late receipts still retain actual usage", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!,
      a = start();
    await execution.beginAttempt(lease, a);
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await execution.claim(f.operation.id)).toBeNull();
    expect(
      await db.aiProviderAttempt.findUnique({ where: { id: a.id } }),
    ).toMatchObject({
      status: "UNKNOWN",
      outcomeUncertain: true,
      totalTokens: null,
    });
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "FAILED", lastErrorCode: "UNCERTAIN_EXECUTION" });
    await execution.recordReceipt(lease, receipt(a));
    expect(
      await db.aiProviderAttempt.findUnique({ where: { id: a.id } }),
    ).toMatchObject({ status: "SUCCEEDED", totalTokens: 16 });
    await expect(
      execution.complete(lease, { marker: "valid" }, contract),
    ).rejects.toMatchObject({ code: "LEASE_LOST" });
  });
  it("persists validated independent proposals, idempotent completions and receipt replays", async () => {
    const f = await running();
    const stored = await execution.complete(
      f.lease,
      { marker: "valid" },
      contract,
    );
    expect(stored).toMatchObject({
      status: "PENDING",
      outputContract: contract.id,
      data: { marker: "valid" },
    });
    expect(
      (await execution.complete(f.lease, { marker: "valid" }, contract))!.id,
    ).toBe(stored!.id);
    // Exact receipt replay is safe; changed measurements are not silently accepted.
    const first = receipt(f.attempt),
      recorded = await db.aiProviderAttempt.findUniqueOrThrow({
        where: { id: f.attempt.id },
      });
    first.finishedAt = recorded.finishedAt!.toISOString();
    await execution.recordReceipt(f.lease, first);
    await expect(
      execution.recordReceipt(f.lease, { ...first, usage: unknownGroqUsage() }),
    ).rejects.toMatchObject({ code: "RECEIPT_CONFLICT" });
    expect((await editorial.get(f.staff, f.draft.id)).document).toEqual(
      f.draft.document,
    );
    expect((await repo.proposal(f.staff, f.operation.id))!.actionable).toBe(
      true,
    );
    expect(
      await repo.findCompatibleResult(f.operation.reuseFingerprint),
    ).toMatchObject({ id: f.operation.id });
  });
  it("rejects wrong output schemas and malformed proposals without completing the operation", async () => {
    const f = await running();
    await expect(
      execution.complete(f.lease, { marker: "invalid" }, contract),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      execution.complete(
        f.lease,
        { marker: "valid" },
        { ...contract, policyVersion: "different.v2" },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      await db.aiEnrichmentProposal.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(0);
  });
  it("blocks completion after cancellation and atomically audits manual cancellation", async () => {
    const f = await running();
    await repo.cancel(
      f.staff,
      f.operation.id,
      randomUUID(),
      "Cancel this test operation",
    );
    await expect(
      execution.complete(f.lease, { marker: "valid" }, contract),
    ).rejects.toMatchObject({ code: "LEASE_LOST" });
    expect(
      await db.aiEnrichmentProposal.count({
        where: { operationId: f.operation.id },
      }),
    ).toBe(0);
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: f.operation.id, action: "ai.enrichment.cancelled" },
      }),
    ).toBe(1);
    await repo.cancel(
      f.staff,
      f.operation.id,
      randomUUID(),
      "Repeated cancellation intent",
    );
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: f.operation.id, action: "ai.enrichment.cancelled" },
      }),
    ).toBe(1);
  });
  it("keeps newer editorial edits and marks old generated results stale", async () => {
    const f = await running();
    await editorial.save(
      f.staff,
      {
        id: f.draft.id,
        revision: f.draft.revision,
        currentStep: 2,
        edits: {
          ...f.draft.document.edits,
          canonical: {
            ...f.draft.document.edits.canonical,
            title: "Manual correction",
          },
        },
      },
      randomUUID(),
    );
    expect(
      await execution.complete(f.lease, { marker: "valid" }, contract),
    ).toMatchObject({ status: "STALE" });
    expect((await repo.proposal(f.staff, f.operation.id))!.actionable).toBe(
      false,
    );
    expect(
      (await editorial.get(f.staff, f.draft.id)).document.edits.canonical.title,
    ).toBe("Manual correction");
  });
  it("detects taxonomy changes while running and after completion", async () => {
    const f = await running(),
      admin = await actor(["ADMIN"]);
    await createTaxonomyRepository(db).mutate(
      admin,
      {
        action: "create",
        kind: "keywords",
        slug: `ai-test-${randomUUID()}`,
        fields: {
          name: `AI runtime ${randomUUID()}`,
          definition: null,
          aliases: [],
          mediaTypes: ["MOVIE"],
          group: "THEME",
        },
        reason: "Test dynamic taxonomy snapshots",
      },
      randomUUID(),
    );
    const proposal = await execution.complete(
      f.lease,
      { marker: "valid" },
      contract,
    );
    expect(proposal!.status).toBe("STALE");
    expect((await repo.proposal(f.staff, f.operation.id))!.actionable).toBe(
      false,
    );
  });
  it("prevents stale/discarded drafts from being claimed or receiving actionable proposals", async () => {
    const f = await running();
    await editorial.transition(
      f.staff,
      f.draft.id,
      f.draft.revision,
      "DISCARDED",
      randomUUID(),
    );
    expect(
      await execution.complete(f.lease, { marker: "valid" }, contract),
    ).toBeNull();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "CANCELLED", lastErrorCode: "DRAFT_DISCARDED" });
    await expect(repo.proposal(f.staff, f.operation.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("persists outbox intent, uses concurrent dispatch claims and recovers after publish failure or crash", async () => {
    const f = await operation();
    const claims = (
      await Promise.all([execution.claimDispatch(), execution.claimDispatch()])
    ).flat();
    expect(claims.filter((c) => c.operationId === f.operation.id)).toHaveLength(
      1,
    );
    const claim = claims.find((c) => c.operationId === f.operation.id)!;
    await execution.settleDispatch(claim, false);
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ dispatchStatus: "PENDING" });
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { nextDispatchAt: new Date(Date.now() - 1000) },
    });
    const retry = (await execution.claimDispatch()).find(
      (c) => c.operationId === f.operation.id,
    )!;
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { dispatchLeaseUntil: new Date(Date.now() - 1000) },
    });
    const recovered = (await execution.claimDispatch()).find(
      (c) => c.operationId === f.operation.id,
    )!;
    expect(recovered.token).not.toBe(retry.token);
    await expect(execution.settleDispatch(retry, true)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await execution.settleDispatch(recovered, true);
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ dispatchStatus: "PUBLISHED", dispatchCount: 3 });
  });
  it("rolls back operations/dispatch on audit failure and supports combined transactional draft updates", async () => {
    const f = await fixture(),
      broken = createEnrichmentRepository(db, () =>
        Promise.reject(new Error("Audit unavailable")),
      );
    await expect(
      broken.request(f.staff, f.input, contract, config, randomUUID()),
    ).rejects.toThrow("Audit unavailable");
    expect(
      await db.aiEnrichmentOperation.count({ where: { draftId: f.draft.id } }),
    ).toBe(0);
    await expect(
      db.$transaction(async (tx) => {
        await requestEnrichmentIntent(
          tx,
          f.staff,
          f.input,
          contract,
          config,
          randomUUID(),
        );
        await tx.editorialImportDraft.update({
          where: { id: f.draft.id },
          data: { revision: { increment: 1 }, currentStep: 2 },
        });
        throw new Error("Rollback both");
      }),
    ).rejects.toThrow("Rollback both");
    expect(
      await db.aiEnrichmentOperation.count({ where: { draftId: f.draft.id } }),
    ).toBe(0);
    expect((await editorial.get(f.staff, f.draft.id)).revision).toBe(
      f.draft.revision,
    );
  });
  it("rolls cancellation back when its required audit write fails", async () => {
    const f = await operation(),
      broken = createEnrichmentRepository(db, () =>
        Promise.reject(new Error("Audit unavailable")),
      );
    await expect(
      broken.cancel(
        f.staff,
        f.operation.id,
        randomUUID(),
        "Test cancellation audit rollback",
      ),
    ).rejects.toThrow("Audit unavailable");
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({ status: "PENDING", completedAt: null });
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: f.operation.id, action: "ai.enrichment.cancelled" },
      }),
    ).toBe(0);
  });
  it("recovers a crashed rate-limit response by scheduling it after cooldown without rebilling early", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!,
      a = start();
    await execution.beginAttempt(lease, a);
    await execution.recordReceipt(lease, {
      ...receipt(a),
      status: "FAILED",
      errorCode: "RATE_LIMIT",
      retryable: true,
      httpStatus: 429,
      retryAfterMs: 3600000,
      usage: unknownGroqUsage(),
    });
    await db.aiEnrichmentOperation.update({
      where: { id: f.operation.id },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await execution.claim(f.operation.id)).toBeNull();
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({
      status: "RUNNING",
      lastErrorCode: "RATE_LIMIT",
      failureRetryable: true,
      attemptCount: 1,
    });
    const deferred = await db.aiEnrichmentOperation.findUniqueOrThrow({
      where: { id: f.operation.id },
    });
    expect(deferred.nextDispatchAt.getTime()).toBeGreaterThan(Date.now());
    expect(deferred.leaseToken).toBeNull();
  });
  it("enforces the active-work constraint and terminal state machine inside PostgreSQL", async () => {
    const f = await operation();
    const {
      id: _id,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...copy
    } = f.operation;
    await expect(
      db.aiEnrichmentOperation.create({
        data: {
          ...copy,
          targetIdentity: json(copy.targetIdentity),
          configuration: json(copy.configuration),
          taxonomySnapshot: json(copy.taxonomySnapshot),
          idempotencyKey: randomUUID(),
        },
      }),
    ).rejects.toThrow();
    await repo.cancel(
      f.staff,
      f.operation.id,
      randomUUID(),
      "Testing terminal state integrity",
    );
    await expect(
      db.aiEnrichmentOperation.update({
        where: { id: f.operation.id },
        data: { status: "RUNNING" },
      }),
    ).rejects.toThrow();
  });
  it("records provider failures, nullable usage and safe per-key monitoring without background audit noise", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!,
      a = start();
    await execution.beginAttempt(lease, a);
    await execution.recordReceipt(lease, {
      ...receipt(a),
      status: "FAILED",
      errorCode: "RATE_LIMIT",
      retryable: true,
      httpStatus: 429,
      retryAfterMs: 60000,
      usage: unknownGroqUsage(),
    });
    await execution.fail(lease, {
      code: "RATE_LIMIT",
      retryable: true,
      retryAfterMs: 60000,
    });
    const tech = await actor(["TECHNICAL_ADMIN"]),
      service = createEnrichmentService({
        requireStaff: () => Promise.resolve(tech),
        database: db,
        configuration: () => config,
        rateLimit,
      });
    const safe = await service.inspect(f.operation.id);
    expect(safe).toMatchObject({
      status: "FAILED",
      lastErrorCode: "RATE_LIMIT",
    });
    expect(safe).not.toHaveProperty("targetIdentity");
    await expect(service.proposal(f.operation.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const summaries = await service.usage(
      new Date(Date.now() - 3600000),
      new Date(Date.now() + 1000),
    );
    expect(
      summaries.find((s) => s.credentialId === "primary")!.unknownUsage,
    ).toBeGreaterThan(0);
    expect(
      summaries.find((s) => s.credentialId === "primary")!.estimatedCostUsd,
    ).toBeNull();
    expect(
      await db.adminAuditEvent.count({ where: { targetId: f.operation.id } }),
    ).toBe(1);
  });
  it("connects mocked Groq receipts to durable attempts and a separately validated proposal", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!;
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: { content: '{"marker":"valid"}' },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 4, completion_tokens: 8, total_tokens: 12 },
      }),
    );
    const client = createGroqClient(config, {
      cooldowns: testCooldowns(),
      fetch,
      logger: { info: vi.fn() },
    });
    const result = await client.generateStructured({
      schema: contract.schema,
      schemaName: "connectivity",
      requestId: randomUUID(),
      messages: [
        { role: "user", content: "Return the structured test marker." },
      ],
      beforeAttempt: async (a) => {
        await execution.beginAttempt(lease, a);
      },
      onAttempt: async (r) => {
        await execution.recordReceipt(lease, r);
      },
    });
    await execution.complete(lease, result.data, contract);
    expect(
      await db.aiProviderAttempt.findUnique({
        where: { id: result.receipt.id },
      }),
    ).toMatchObject({
      totalTokens: 12,
      credentialId: "primary",
      status: "SUCCEEDED",
    });
    expect((await repo.proposal(f.staff, f.operation.id))!.actionable).toBe(
      true,
    );
  });
  it("persists failover attempts under their real organizations and completes exactly one reviewable proposal", async () => {
    const f = await fixture();
    const routed = loadGroqEnvironment({
      GROQ_CREDENTIALS_JSON: JSON.stringify([
        {
          id: "key-a",
          organizationId: "org_a",
          projectId: "production",
          priority: 10,
          apiKey: "gsk_" + "a".repeat(35),
        },
        {
          id: "key-b",
          organizationId: "org_b",
          projectId: "secondary",
          priority: 20,
          apiKey: "gsk_" + "b".repeat(35),
        },
      ]),
    });
    const created = await repo.request(
      f.staff,
      f.input,
      contract,
      routed,
      randomUUID(),
    );
    operations.push(created.operation.id);
    const runner = createEnrichmentExecution(
      db,
      { serviceId: "routing-test-worker" },
      { credentials: () => routed.credentials },
    );
    const lease = (await runner.claim(created.operation.id))!;
    await expect(
      runner.beginAttempt(lease, {
        ...start(),
        credentialId: "key-a",
        organizationId: "wrong_org",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "retry-after": "60" } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: { content: '{"marker":"valid"}' },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 11,
            completion_tokens: 9,
            total_tokens: 20,
            completion_tokens_details: { reasoning_tokens: 7 },
          },
        }),
      );
    const client = createGroqClient(routed, {
      fetch,
      cooldowns: testCooldowns(),
      logger: { info: vi.fn() },
    });
    const result = await client.generateStructured({
      schema: contract.schema,
      schemaName: "routing_test",
      requestId: randomUUID(),
      routing: operationRoutingPolicy(created.operation),
      messages: [
        { role: "user", content: "Return the structured test marker." },
      ],
      beforeAttempt: async (a) => {
        await runner.beginAttempt(lease, a);
      },
      onAttempt: async (r) => {
        await runner.recordReceipt(lease, r);
      },
    });
    await runner.complete(lease, result.data, contract);
    await runner.complete(lease, result.data, contract);
    const attempts = await db.aiProviderAttempt.findMany({
      where: { operationId: created.operation.id },
      orderBy: { sequence: "asc" },
    });
    expect(attempts).toMatchObject([
      {
        sequence: 1,
        credentialId: "key-a",
        organizationId: "org_a",
        projectId: "production",
        status: "FAILED",
        errorCode: "RATE_LIMIT",
        totalTokens: null,
        cooldown: { scope: "ORGANIZATION" },
      },
      {
        sequence: 2,
        credentialId: "key-b",
        organizationId: "org_b",
        projectId: "secondary",
        status: "SUCCEEDED",
        totalTokens: 20,
        outputTokens: 9,
        reasoningTokens: 7,
      },
    ]);
    expect(
      await db.aiEnrichmentProposal.count({
        where: { operationId: created.operation.id },
      }),
    ).toBe(1);
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: created.operation.id },
      }),
    ).toBe(1);
    expect((await editorial.get(f.staff, f.draft.id)).document).toEqual(
      f.draft.document,
    );
  });
  it("stores all-organizations-exhausted as an explicit retryable operation failure", async () => {
    const f = await operation(),
      lease = (await execution.claim(f.operation.id))!;
    const client = createGroqClient(config, {
      cooldowns: testCooldowns(),
      logger: { info: vi.fn() },
      fetch: vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(
          new Response(null, { status: 429, headers: { "retry-after": "30" } }),
        ),
    });
    let failure: unknown;
    try {
      await client.generateStructured({
        schema: contract.schema,
        schemaName: "exhaustion_test",
        requestId: randomUUID(),
        routing: operationRoutingPolicy(f.operation),
        messages: [{ role: "user", content: "Return the structured marker." }],
        beforeAttempt: async (a) => {
          await execution.beginAttempt(lease, a);
        },
        onAttempt: async (r) => {
          await execution.recordReceipt(lease, r);
        },
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: "NO_ELIGIBLE_CREDENTIAL",
      retryable: true,
    });
    await execution.fail(lease, {
      code: "NO_ELIGIBLE_CREDENTIAL",
      retryable: true,
      retryAfterMs: 30000,
    });
    expect(
      await db.aiEnrichmentOperation.findUnique({
        where: { id: f.operation.id },
      }),
    ).toMatchObject({
      status: "FAILED",
      lastErrorCode: "NO_ELIGIBLE_CREDENTIAL",
      attemptCount: 1,
    });
  });
});

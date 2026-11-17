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
import { staffFixture } from "../../content/src/fixtures.ts";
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

  it("creates a durable draft-linked intent with dynamic taxonomy and atomic audit, without changing draft or Title", async () => {
    const f = await fixture(),
      titleCount = await db.title.count();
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
    expect(await db.title.count()).toBe(titleCount);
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
  it("does not automatically retry a crashed execution with a persisted rate-limit receipt", async () => {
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
      status: "FAILED",
      lastErrorCode: "RATE_LIMIT",
      failureRetryable: true,
      attemptCount: 1,
    });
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

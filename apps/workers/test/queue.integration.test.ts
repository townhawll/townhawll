import { randomUUID, randomInt } from "node:crypto";
import { fileURLToPath } from "node:url";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { createTestHarness, type TestHarness } from "wrangler";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import {
  connectivityTask,
  overviewGenresTask,
  keywordsTask,
} from "@townhawll/ai/tasks";
import { editorialField } from "../../../packages/content/src/editorial/document.ts";
import { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { createEnrichmentRepository } from "@townhawll/ai/repository";
import { createEditorialRepository } from "../../../packages/content/src/editorial/repository.ts";
import { handoff } from "../../../packages/content/src/editorial/fixtures.ts";
import { staffFixture } from "../../../packages/content/src/fixtures.ts";
import type { Env } from "../src/index.ts";

const enabled = process.env.TOWNHAWLL_WORKER_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  const redis = new URL(process.env.REDIS_URL ?? "");
  if (
    ![url.hostname, redis.hostname].every((host) =>
      ["localhost", "127.0.0.1", "[::1]"].includes(host),
    ) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error(
      "Worker integration tests require isolated local PostgreSQL and Redis.",
    );
}
describe.skipIf(!enabled)(
  "Cloudflare queue execution with local PostgreSQL and Redis",
  () => {
    let harness: TestHarness, db: typeof import("@townhawll/db").db;
    const credentials = JSON.stringify([
      {
        id: "local-test",
        apiKey: "gsk_" + "a".repeat(35),
        organizationId: "local-test",
      },
    ]);
    const configuration = loadGroqEnvironment({
      GROQ_CREDENTIALS_JSON: credentials,
    });
    beforeAll(async () => {
      vi.stubEnv(
        "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE",
        process.env.DATABASE_URL,
      );
      ({ db } = await import("@townhawll/db"));
      harness = createTestHarness({
        root: fileURLToPath(new URL("./", import.meta.url)),
        workers: [
          {
            config: {
              name: "ai-queue-test",
              main: fileURLToPath(new URL("./worker.ts", import.meta.url)),
              compatibility_date: "2026-11-17",
              compatibility_flags: ["nodejs_compat"],
              hyperdrive: [
                {
                  binding: "HYPERDRIVE",
                  id: "00000000000000000000000000000000",
                  localConnectionString: process.env.DATABASE_URL!,
                },
              ],
              vars: {
                REDIS_URL: process.env.REDIS_URL!,
                GROQ_CREDENTIALS_JSON: credentials,
                NODE_ENV: "test",
              },
              kv_namespaces: [
                { binding: "DLQ_RECEIPTS", id: "local-dlq-observer" },
              ],
              queues: {
                producers: [
                  { binding: "AI_ENRICHMENT_QUEUE", queue: "ai-queue-test" },
                ],
                consumers: [
                  {
                    queue: "ai-queue-test",
                    max_batch_size: 1,
                    max_batch_timeout: 0,
                    max_concurrency: 2,
                    // Exercise native exhaustion immediately; production permits five retries.
                    max_retries: 0,
                    dead_letter_queue: "ai-queue-test-dlq",
                  },
                  {
                    queue: "ai-queue-test-dlq",
                    max_batch_size: 1,
                    max_batch_timeout: 0,
                  },
                ],
              },
            },
          },
        ],
      });
      await harness.listen();
      const runtime = await harness.getWorker<Env>().getEnv();
      if (
        runtime.GROQ_CREDENTIALS_JSON !== credentials ||
        runtime.REDIS_URL !== process.env.REDIS_URL
      )
        throw new Error(
          "Queue tests must not load private development configuration.",
        );
    });
    afterAll(async () => {
      await harness?.close();
      await db?.$disconnect();
      vi.unstubAllEnvs();
    });
    async function operation(editorial = false, keywords = false) {
      const user = await db.user.create({
        data: {
          email: `queue-${randomUUID()}@example.test`,
          emailVerified: new Date(),
          staffRoleAssignments: { create: { role: "CONTENT_EDITOR" } },
        },
      });
      const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
      const candidate = handoff(
        "MOVIE",
        String(randomInt(1000000, 2000000000)),
      );
      if (editorial)
        candidate.candidate.title.overview = editorialField(
          "An undercover spy enters a secluded town to investigate a criminal syndicate while residents protect their closely guarded secrets.",
          candidate.candidate.title.mappings[0]!,
        );
      const { draft } = await createEditorialRepository(db).create(
        staff,
        candidate,
        randomUUID(),
      );
      const { operation } = await createEnrichmentRepository(db).request(
        staff,
        {
          draftId: draft.id,
          revision: draft.revision,
          task: keywords ? "KEYWORDS" : connectivityTask.task,
          idempotencyKey: randomUUID(),
        },
        keywords
          ? keywordsTask
          : editorial
            ? overviewGenresTask
            : connectivityTask,
        configuration,
        randomUUID(),
      );
      return { operation, draft, staff };
    }
    async function waitFor(id: string, status: string) {
      await expect
        .poll(
          async () =>
            (
              await db.aiEnrichmentOperation.findUniqueOrThrow({
                where: { id },
              })
            ).status,
          { timeout: 20000, interval: 100 },
        )
        .toBe(status);
    }
    it("consumes concurrent native queue messages, commits one receipt/proposal and reuses scoped clients across invocations", async () => {
      const queue = (await harness.getWorker<Env>().getEnv())
        .AI_ENRICHMENT_QUEUE;
      for (let n = 0; n < 2; n++) {
        const f = await operation(),
          message = { version: 1 as const, operationId: f.operation.id };
        await Promise.all([queue.send(message), queue.send(message)]);
        await waitFor(f.operation.id, "COMPLETED");
        await queue.send(message);
        expect(
          await db.aiProviderAttempt.count({
            where: { operationId: f.operation.id },
          }),
        ).toBe(1);
        expect(
          await db.aiEnrichmentProposal.findUnique({
            where: { operationId: f.operation.id },
          }),
        ).toMatchObject({ data: { ok: true }, status: "PENDING" });
        expect(
          await db.aiProviderAttempt.findFirst({
            where: { operationId: f.operation.id },
          }),
        ).toMatchObject({ credentialId: "local-test", totalTokens: 15 });
        expect(
          (
            await db.editorialImportDraft.findUniqueOrThrow({
              where: { id: f.draft.id },
            })
          ).revision,
        ).toBe(f.draft.revision);
      }
    });
    it("runs the actual scheduled recovery handler for an unpublished intent", async () => {
      const f = await operation();
      await harness
        .getWorker()
        .scheduled({ cron: "*/2 * * * *", scheduledTime: new Date() });
      await waitFor(f.operation.id, "COMPLETED");
      expect(
        await db.aiProviderAttempt.count({
          where: { operationId: f.operation.id },
        }),
      ).toBe(1);
    });
    it("delivers an editorial proposal and persists explicit acceptance through the normal review service", async () => {
      const f = await operation(true),
        queue = (await harness.getWorker<Env>().getEnv()).AI_ENRICHMENT_QUEUE;
      await queue.send({ version: 1, operationId: f.operation.id });
      await waitFor(f.operation.id, "COMPLETED");
      const service = createEditorialEnrichmentService({
        database: db,
        requireStaff: () => Promise.resolve(f.staff),
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 10,
            retryAfterSeconds: 0,
          }),
      });
      expect(
        (
          await service.execute(
            { action: "status", draftId: f.draft.id },
            randomUUID(),
          )
        ).state!.proposal!.overview.text,
      ).not.toBeNull();
      const accepted = await service.execute(
        {
          action: "decide",
          draftId: f.draft.id,
          revision: f.draft.revision,
          operationId: f.operation.id,
          field: "overview",
          decision: "ACCEPTED",
        },
        randomUUID(),
      );
      const resumed = await createEditorialRepository(db).get(
        f.staff,
        f.draft.id,
      );
      expect(resumed.document.edits.overviewSelection).toEqual({
        source: "AI",
        operationId: f.operation.id,
      });
      expect(resumed.document.edits.changes.title!.overview).toEqual(
        accepted.draft!.document.edits.changes.title!.overview,
      );
      expect(
        await db.aiProviderAttempt.count({
          where: { operationId: f.operation.id },
        }),
      ).toBe(1);
    });
    it("queues keywords independently, accepts persisted evidence and preserves selections after regeneration", async () => {
      const f = await operation(true, true),
        queue = (await harness.getWorker<Env>().getEnv()).AI_ENRICHMENT_QUEUE;
      const titleCount = await db.title.count();
      await queue.send({ version: 1, operationId: f.operation.id });
      await waitFor(f.operation.id, "COMPLETED");
      const service = createEditorialEnrichmentService({
        database: db,
        requireStaff: () => Promise.resolve(f.staff),
        configuration: () => configuration,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 10,
            retryAfterSeconds: 0,
          }),
        publish: async (message) => {
          await queue.send(message);
        },
      });
      const state = (
        await service.execute(
          { action: "status", task: "KEYWORDS", draftId: f.draft.id },
          randomUUID(),
        )
      ).state!;
      expect(state.keywordProposal?.suggestions[0]?.id).toBe(
        "keywords:espionage",
      );
      const accepted = await service.execute(
        {
          action: "decide",
          task: "KEYWORDS",
          draftId: f.draft.id,
          revision: f.draft.revision,
          operationId: f.operation.id,
          field: "keyword",
          keywordId: "keywords:espionage",
          decision: "ACCEPTED",
        },
        randomUUID(),
      );
      const resumed = await createEditorialRepository(db).get(
        f.staff,
        f.draft.id,
      );
      expect(resumed.document.edits.canonicalTaxonomy?.keywordIds).toEqual([
        "keywords:espionage",
      ]);
      expect(resumed.document.edits.changes.title?.overview).toBeUndefined();
      const regenerated = await service.execute(
        {
          action: "generate",
          task: "KEYWORDS",
          draftId: resumed.id,
          revision: accepted.draft!.revision,
          idempotencyKey: randomUUID(),
          regenerate: true,
        },
        randomUUID(),
      );
      await waitFor(regenerated.state!.operationId, "COMPLETED");
      expect(
        (await createEditorialRepository(db).get(f.staff, f.draft.id)).document
          .edits.canonicalTaxonomy?.keywordIds,
      ).toEqual(["keywords:espionage"]);
      expect(
        await db.aiProviderAttempt.count({
          where: { operationId: f.operation.id },
        }),
      ).toBe(1);
      expect(await db.title.count()).toBe(titleCount);
    });
    it("routes an exhausted malformed delivery to the native dead-letter queue", async () => {
      const env = await harness
        .getWorker<Env & { DLQ_RECEIPTS: KVNamespace }>()
        .getEnv();
      const message = { version: 99, operationId: randomUUID() };
      await (env.AI_ENRICHMENT_QUEUE as Queue<unknown>).send(message);
      await expect
        .poll(() => env.DLQ_RECEIPTS.get("last", "json"), {
          timeout: 10000,
          interval: 100,
        })
        .toEqual(message);
    });
  },
);

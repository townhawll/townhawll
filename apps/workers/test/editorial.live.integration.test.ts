import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { it, expect, vi } from "vitest";
import { createTestHarness } from "wrangler";
import { createWorkerDatabase } from "@townhawll/db/worker";
import { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { createEditorialRepository } from "../../../packages/content/src/editorial/repository.ts";
import { handoff } from "../../../packages/content/src/editorial/fixtures.ts";
import { editorialField } from "../../../packages/content/src/editorial/document.ts";
import { staffFixture } from "../../../packages/content/src/fixtures.ts";
import captures from "../../../packages/ai/src/fixtures/overview-regressions.json" with { type: "json" };
import type { Env } from "../src/index.ts";

const keywordLive = process.env.TOWNHAWLL_KEYWORD_AI_LIVE === "1";
it.skipIf(process.env.TOWNHAWLL_EDITORIAL_AI_LIVE !== "1" && !keywordLive)(
  "generates and reviews one live editorial proposal through the local Worker queue",
  async () => {
    const connectionString = process.env.DATABASE_URL!,
      redisUrl = process.env.REDIS_URL!;
    const url = new URL(connectionString),
      redis = new URL(redisUrl);
    if (
      ![url.hostname, redis.hostname].every((host) =>
        ["127.0.0.1", "localhost", "[::1]"].includes(host),
      ) ||
      !url.pathname.endsWith("_test")
    )
      throw new Error(
        "Live editorial verification requires disposable local PostgreSQL and Redis.",
      );
    const configuration = loadGroqEnvironment();
    configuration.settings = {
      ...configuration.settings,
      maxCompletionTokens: 1500,
      reasoningEffort: "low",
    };
    const db = createWorkerDatabase({ connectionString });
    vi.stubEnv(
      "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE",
      connectionString,
    );
    const harness = createTestHarness({
      root: fileURLToPath(new URL("./", import.meta.url)),
      workers: [
        {
          config: {
            name: "editorial-live",
            main: fileURLToPath(new URL("../src/index.ts", import.meta.url)),
            compatibility_date: "2026-11-17",
            compatibility_flags: ["nodejs_compat"],
            hyperdrive: [
              {
                binding: "HYPERDRIVE",
                id: "00000000000000000000000000000000",
                localConnectionString: connectionString,
              },
            ],
            vars: {
              REDIS_URL: redisUrl,
              GROQ_CREDENTIALS_JSON: JSON.stringify(configuration.credentials),
              GROQ_MODEL: configuration.settings.model,
              NODE_ENV: "test",
            },
            queues: {
              producers: [
                { binding: "AI_ENRICHMENT_QUEUE", queue: "editorial-live" },
              ],
              consumers: [
                {
                  queue: "editorial-live",
                  max_batch_size: 1,
                  max_batch_timeout: 0,
                  max_retries: 0,
                  max_concurrency: 1,
                },
              ],
            },
          },
        },
      ],
    });
    try {
      await harness.listen();
      const captured = captures[0]!;
      if (typeof captured.id !== "string")
        throw new Error("Live fixture requires a verified provider identity.");
      const existing = await db.editorialImportDraft.findFirst({
        where: {
          provider: "TMDB",
          providerEntity: "movie",
          providerExternalId: captured.id,
          status: { not: "DISCARDED" },
        },
        select: { creator: { select: { id: true, email: true } } },
      });
      if (
        existing &&
        (!existing.creator.email.startsWith("editorial-live-") ||
          !existing.creator.email.endsWith("@example.test"))
      )
        throw new Error(
          "The live fixture identity is owned by an unrelated test account.",
        );
      const user =
        existing?.creator ??
        (await db.user.create({
          data: {
            email: `editorial-live-${randomUUID()}@example.test`,
            emailVerified: new Date(),
            staffRoleAssignments: { create: { role: "CONTENT_EDITOR" } },
          },
        }));
      const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
      const candidate = handoff("MOVIE", captured.id);
      candidate.candidate.title.title = captured.title;
      const provenance = candidate.candidate.title.mappings[0]!;
      candidate.candidate.title.primaryReleaseDate = editorialField(
        { precision: "YEAR", year: captured.year },
        provenance,
      );
      candidate.candidate.title.overview = editorialField(
        captured.overview,
        provenance,
      );
      candidate.candidate.genres = editorialField(
        captured.genres.map((genre) => ({
          identity: {
            provider: "TMDB" as const,
            entity: "genre" as const,
            id: genre.id,
          },
          name: genre.name,
          provenance,
        })),
        provenance,
      );
      const drafts = createEditorialRepository(db),
        { draft } = await drafts.create(staff, candidate, randomUUID());
      const queue = (await harness.getWorker<Env>().getEnv())
        .AI_ENRICHMENT_QUEUE;
      const sent = new Set<string>();
      const service = createEditorialEnrichmentService({
        database: db,
        configuration: () => configuration,
        requireStaff: () => Promise.resolve(staff),
        publish: async (message) => {
          await queue.send(message);
          sent.add(message.operationId);
        },
      });
      const result = await service.execute(
        {
          action: "generate",
          task: keywordLive ? "KEYWORDS" : "OVERVIEW_GENRES",
          draftId: draft.id,
          revision: draft.revision,
          idempotencyKey: randomUUID(),
          regenerate: true,
        },
        randomUUID(),
      );
      const id = result.state!.operationId;
      if (!sent.has(id)) await queue.send({ version: 1, operationId: id });
      await expect
        .poll(
          async () =>
            (
              await db.aiEnrichmentOperation.findUniqueOrThrow({
                where: { id },
              })
            ).status,
          { timeout: 90000, interval: 1000 },
        )
        .toBe("COMPLETED");
      const state = (
        await service.execute(
          {
            action: "status",
            task: keywordLive ? "KEYWORDS" : "OVERVIEW_GENRES",
            draftId: draft.id,
          },
          randomUUID(),
        )
      ).state!;
      const keyword = state.keywordProposal?.suggestions[0];
      if (!keywordLive) expect(state.proposal!.overview.text).not.toBeNull();
      if (keywordLive)
        expect(state.keywordProposal).toMatchObject({
          mode: "SOURCE_SUPPORTED",
        });
      if (!keywordLive || keyword) {
        const accepted = await service.execute(
          {
            action: "decide",
            task: keywordLive ? "KEYWORDS" : "OVERVIEW_GENRES",
            draftId: draft.id,
            revision: draft.revision,
            operationId: id,
            field: keywordLive ? "keyword" : "overview",
            ...(keyword ? { keywordId: keyword.id } : {}),
            decision: "ACCEPTED",
          },
          randomUUID(),
        );
        const resumed = await drafts.get(staff, draft.id);
        if (keyword)
          expect(
            resumed.document.edits.canonicalTaxonomy?.keywordIds,
          ).toContain(keyword.id);
        else
          expect(resumed.document.edits.changes.title!.overview).toEqual(
            accepted.draft!.document.edits.changes.title!.overview,
          );
        expect(resumed.document.source.title.overview).toEqual(
          draft.document.source.title.overview,
        );
      }
      const attempts = await db.aiProviderAttempt.findMany({
        where: { operationId: id },
      });
      console.info(
        JSON.stringify({
          operationId: id,
          title: captured.title,
          ...(keywordLive
            ? { keywords: state.keywordProposal }
            : {
                overview: state.proposal!.overview,
                genres: state.proposal!.genres,
              }),
          attempts: attempts.map((attempt) => ({
            status: attempt.status,
            inputTokens: attempt.inputTokens,
            outputTokens: attempt.outputTokens,
            totalTokens: attempt.totalTokens,
            reasoningTokens: attempt.reasoningTokens,
            cachedInputTokens: attempt.cachedInputTokens,
          })),
        }),
      );
    } finally {
      await harness.close();
      await db.$disconnect();
      vi.unstubAllEnvs();
    }
  },
  120000,
);

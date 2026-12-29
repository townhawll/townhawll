import { coverOriginalKey, coverOutputKey } from "@townhawll/db/cover-media";
import { createCoverFixtureBytes } from "../../../packages/content/src/cover-processing.fixture.ts";
import { createCoverMediaServices } from "../../media-processor/src/cover-media.js";
import { randomUUID, randomInt } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { createTestHarness, type TestHarness } from "wrangler";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import {
  connectivityTask,
  overviewGenresTask,
  keywordsTask,
} from "@townhawll/ai/tasks";
import {
  editorialField,
  editPersonBiography,
  missing,
} from "../../../packages/content/src/editorial/document.ts";
import { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { createEnrichmentRepository } from "@townhawll/ai/repository";
import { createEditorialRepository } from "../../../packages/content/src/editorial/repository.ts";
import { handoff } from "../../../packages/content/src/editorial/fixtures.ts";
import { contributorHandoff } from "../../../packages/content/src/editorial/contributors.fixtures.ts";
import type { MediaCandidate } from "../../../packages/integrations/src/contracts.ts";
import { staffFixture } from "../../../packages/content/src/fixtures.ts";
import { createEditorialService } from "@townhawll/content/editorial-server";
import type { EditorialEdits } from "@townhawll/content/editorial-contracts";
import {
  dispatchCatalogueMedia,
  reserveSelectedArtwork,
} from "@townhawll/content/catalogue-media";
import { mediaCandidateKey } from "../../../packages/integrations/src/selection/index.ts";
import { createMediaHttpServer } from "../../media-processor/src/http-server.js";
import { createMediaExecutionServices } from "../../media-processor/src/execute-catalogue-media.js";
import { downloadSourceImage } from "../../media-processor/src/download-source.js";
import type { Env } from "../src/index.ts";
import {
  mediaDispatchCron,
  mediaCleanupCron,
  mediaReconciliationCron,
  notificationMaintenanceCron,
} from "../src/schedules.ts";

vi.mock("../../media-processor/src/download-source.js", () => ({
  downloadSourceImage: vi.fn(),
}));
const png = readFileSync(
  new URL("./fixtures/catalogue-poster.png", import.meta.url),
);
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
    let stopMedia: (() => Promise<boolean>) | undefined;
    const objects = new Map<
      string,
      {
        byteSize: number;
        mimeType: string;
        contentHash: string;
        cacheControl: undefined;
      }
    >();
    type CoverStorage = NonNullable<
      Parameters<typeof createCoverMediaServices>[1]
    >;
    const coverObjects = new Map<
      string,
      NonNullable<Awaited<ReturnType<CoverStorage["readObject"]>>>
    >();
    const invocationSecret = "isolated-worker-media-invocation-00000000";
    let onUpload: (() => Promise<void>) | undefined;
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
      vi.mocked(downloadSourceImage).mockImplementation(({ sourceUrl }) =>
        Promise.resolve(
          sourceUrl.includes("/invalid-fixture.jpg")
            ? {
                ok: false,
                failure: {
                  stage: "download",
                  code: "HTTP_FAILURE",
                  retryable: false,
                },
                download: { attempts: 1, durationMs: 0 },
              }
            : {
                ok: true,
                bytes: png,
                download: {
                  attempts: 1,
                  durationMs: 0,
                  byteSize: png.byteLength,
                },
              },
        ),
      );
      const { server, close } = createMediaHttpServer({
        secret: invocationSecret,
        covers: createCoverMediaServices(db, {
          uploadObject({ key, body, contentType }) {
            coverObjects.set(key, { body, contentType });
            return Promise.resolve();
          },
          readObject(key) {
            return Promise.resolve(coverObjects.get(key) ?? null);
          },
          deleteObject(key) {
            coverObjects.delete(key);
            return Promise.resolve();
          },
        }),
        services: createMediaExecutionServices(db, {
          async uploadObject(input) {
            await onUpload?.();
            const reused = objects.has(input.key);
            objects.set(input.key, {
              byteSize: input.byteSize,
              mimeType: input.mimeType,
              contentHash: input.contentHash,
              cacheControl: undefined,
            });
            const receipt = {
              objectKey: input.key,
              publicUrl: null,
              attempts: 1,
              durationMs: 0,
            };
            return reused
              ? {
                  ...receipt,
                  disposition: "reused",
                  verification: "DOWNLOADED_SHA256",
                }
              : {
                  ...receipt,
                  disposition: "created",
                  verification: "HEAD_METADATA",
                };
          },
          inspectObject: (key) => Promise.resolve(objects.get(key) ?? null),
          deleteObject: (key) => {
            objects.delete(key);
            return Promise.resolve();
          },
        }),
      });
      stopMedia = close;
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing local processor port.");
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
                MEDIA_PROCESSOR_ORIGIN: `http://127.0.0.1:${address.port}`,
                MEDIA_PROCESSOR_INVOCATION_SECRET: invocationSecret,
              },
              kv_namespaces: [
                { binding: "DLQ_RECEIPTS", id: "local-dlq-observer" },
              ],
              queues: {
                producers: [
                  { binding: "AI_ENRICHMENT_QUEUE", queue: "ai-queue-test" },
                  {
                    binding: "CATALOGUE_MEDIA_QUEUE",
                    queue: "townhawll-media-development",
                  },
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
                  {
                    queue: "townhawll-media-development",
                    max_batch_size: 1,
                    max_batch_timeout: 0,
                    max_concurrency: 2,
                    max_retries: 0,
                    dead_letter_queue: "townhawll-media-development-dlq",
                  },
                  {
                    queue: "townhawll-media-development-dlq",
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
      await stopMedia?.();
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
    it("dispatches a private cover job through the shared media queue and processor", async () => {
      const franchise = await db.franchise.create({
        data: { name: "Queue cover fixture " + randomUUID() },
      });
      const job = await db.coverMediaJob.create({
        data: {
          id: randomUUID(),
          scope: "franchises",
          ownerId: franchise.id,
          state: "QUEUED",
          dispatchAfter: new Date(),
        },
      });
      coverObjects.set(coverOriginalKey(job), {
        body: await createCoverFixtureBytes(),
        contentType: "image/png",
      });
      const worker = harness.getWorker<Env>();
      await worker.scheduled({
        cron: mediaDispatchCron,
        scheduledTime: new Date(),
      });
      await expect
        .poll(
          async () =>
            (await db.franchise.findUnique({ where: { id: franchise.id } }))
              ?.coverObjectKey,
          { timeout: 15_000 },
        )
        .toBe(coverOutputKey(job));
      await expect
        .poll(() => coverObjects.has(coverOriginalKey(job)), { timeout: 5_000 })
        .toBe(false);
      expect(coverObjects.get(coverOutputKey(job))?.contentType).toBe(
        "image/webp",
      );

      await db.franchise.update({
        where: { id: franchise.id },
        data: { coverObjectKey: null },
      });
      await db.coverMediaJob.update({
        where: { id: job.id },
        data: {
          obsoleteKey: coverOutputKey(job),
          cleanupAfter: new Date(),
          dispatchAfter: new Date(),
        },
      });
      await worker.scheduled({
        cron: mediaDispatchCron,
        scheduledTime: new Date(),
      });
      await expect
        .poll(() => coverObjects.has(coverOutputKey(job)), { timeout: 10_000 })
        .toBe(false);
    });

    it("dispatches and activates default portraits and season posters, preserving artwork choices", async () => {
      const id = () => String(randomInt(1_000_000, 2_000_000_000));
      const user = await db.user.create({
        data: {
          email: `artwork-${id()}@example.test`,
          emailVerified: new Date(),
        },
      });
      const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
      const repository = createEditorialRepository(db);
      const service = createEditorialService({
        requireStaff: () => Promise.resolve(staff),
        repository,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 100,
            retryAfterSeconds: 0,
          }),
      });
      const cast = [0, 1, 2].map((order) => ({
        id: id(),
        job: null,
        type: "CAST" as const,
        order,
      }));
      const source = contributorHandoff("SERIES", cast, id());
      function image(
        owner: MediaCandidate["owner"],
        filename: string,
      ): MediaCandidate {
        return {
          owner,
          purpose: owner.kind === "PERSON" ? "PERSON_IMAGE" : "POSTER",
          sourceType: owner.kind === "PERSON" ? "PROFILE" : "POSTER",
          providerAssetId: `/${filename}.jpg`,
          sourceUrl: `https://image.tmdb.org/t/p/original/${filename}.jpg`,
          width: 800,
          height: 1200,
          languageCode: null,
          provenance: {
            ...source.candidate.title.mappings[0]!,
            identity: owner.identity,
          },
        };
      }
      for (const person of source.candidate.people) {
        const portrait = image(
          { kind: "PERSON", identity: person.identity },
          person.identity.id,
        );
        person.media = editorialField([portrait], person.provenance);
      }
      const titleIdentity = source.candidate.title.identity;
      const alternate = "season-2-alternate";
      const seasons = [0, 1, 2, 3, 4].map((seasonNumber) => {
        const identity = {
          provider: "TMDB",
          entity: "season",
          id: id(),
        } as const;
        const owner = { kind: "SEASON", identity } as const;
        const poster = image(owner, `default-${seasonNumber}`);
        return {
          identity,
          seriesIdentity: titleIdentity,
          seasonNumber,
          name: `Season ${seasonNumber}`,
          airDate: missing,
          episodeCount: missing,
          media:
            seasonNumber === 4
              ? missing
              : editorialField(
                  seasonNumber === 2
                    ? [poster, image(owner, alternate)]
                    : [poster],
                  poster.provenance,
                ),
          provenance: poster.provenance,
        };
      });
      source.candidate.seasons = editorialField(
        seasons,
        source.candidate.title.mappings[0]!,
      );
      async function submit(
        handoff: typeof source,
        choices: Pick<EditorialEdits, "selectedMedia" | "excludedArtworkSlots">,
      ) {
        const { draft } = await repository.create(staff, handoff, randomUUID());
        const featured = handoff.candidate.people.slice(0, 2);
        const edits = featured.reduce(
          (current, person) =>
            editPersonBiography(
              current,
              person,
              "Reviewed biography for this test contributor.",
            ),
          draft.document.edits,
        );
        const saved = await repository.save(
          staff,
          {
            id: draft.id,
            revision: draft.revision,
            currentStep: 7,
            edits: {
              ...edits,
              changes: {
                ...edits.changes,
                title: {
                  isAnime: editorialField(
                    false,
                    handoff.candidate.title.mappings[0]!,
                  ),
                },
              },
              featuredCast: featured.map(({ identity }) => identity),
              ...choices,
            },
          },
          randomUUID(),
        );
        let revision = saved.revision;
        for (const { identity } of featured) {
          ({ revision } = await repository.biography(
            staff,
            { id: draft.id, revision, identity, decision: "ACCEPTED" },
            randomUUID(),
          ));
        }
        const checked = await service.review(
          { action: "review", id: draft.id, revision },
          randomUUID(),
        );
        expect(checked.review.errors).toEqual([]);
        expect(checked.review.warnings).toContainEqual({
          code: "MISSING_POSTER",
          path: "selectedMedia",
        });
        return service.submit(
          { action: "submit", id: draft.id, revision: checked.draft.revision },
          randomUUID(),
        );
      }
      const title = await submit(source, {
        selectedMedia: [
          {
            key: mediaCandidateKey(
              image(
                { kind: "SEASON", identity: seasons[2]!.identity },
                alternate,
              ),
            ),
            purpose: "POSTER",
          },
        ],
        excludedArtworkSlots: [
          `TMDB:person:${cast[1]!.id}:PERSON_IMAGE`,
          `TMDB:season:${seasons[3]!.identity.id}:POSTER`,
        ],
      });
      const artwork = () =>
        db.mediaAsset.findMany({
          where: {
            OR: [
              { season: { seriesTitleId: title.id } },
              { person: { credits: { some: { titleId: title.id } } } },
            ],
          },
          orderBy: { providerAssetId: "asc" },
          include: {
            currentVersion: { include: { variants: true } },
            versions: true,
          },
        });
      const pending = await artwork();
      expect(
        pending.map(({ providerAssetId }) => providerAssetId).sort(),
      ).toEqual(
        [
          `/${cast[0]!.id}.jpg`,
          "/default-1.jpg",
          "/season-2-alternate.jpg",
        ].sort(),
      );
      expect(
        pending.every(
          ({ versions }) => versions.length === 1 && versions[0]?.dispatchAfter,
        ),
      ).toBe(true);
      const worker = harness.getWorker<Env>();
      await worker.scheduled({
        cron: mediaDispatchCron,
        scheduledTime: new Date(),
      });
      await expect
        .poll(
          async () =>
            (await artwork()).filter(
              ({ currentVersion }) => currentVersion?.status === "READY",
            ).length,
          { timeout: 15_000 },
        )
        .toBe(3);
      const processed = await artwork();
      for (const slot of processed) {
        const variants = slot.currentVersion!.variants;
        expect(variants.map(({ type }) => type).sort()).toEqual(
          slot.personId ? ["OPTIMIZED"] : ["CARD", "MASTER"],
        );
        for (const { objectKey, contentHash, byteSize } of variants) {
          expect(objects.get(objectKey)).toMatchObject({
            contentHash,
            byteSize: Number(byteSize),
          });
          expect(contentHash).toMatch(/^[0-9a-f]{64}$/);
        }
      }
      const other = contributorHandoff("MOVIE", [cast[0]!], id());
      const shared = other.candidate.people[0]!;
      shared.media = editorialField(
        [
          image(
            { kind: "PERSON", identity: shared.identity },
            "another-portrait",
          ),
        ],
        shared.provenance,
      );
      await submit(other, { selectedMedia: [] });
      const portrait = processed.find(({ personId }) => personId)!;
      expect(
        await db.mediaAsset.findUniqueOrThrow({
          where: { id: portrait.id },
          include: { versions: true },
        }),
      ).toMatchObject({
        currentVersionId: portrait.currentVersionId,
        versions: [{ id: portrait.currentVersionId }],
      });
    });

    it("recovers a failed enqueue and processes only the approved artwork through native queue delivery", async () => {
      const id = String(randomInt(1_000_000, 2_000_000_000));
      const user = await db.user.create({
        data: { email: `media-${id}@example.test`, emailVerified: new Date() },
      });
      const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
      const repository = createEditorialRepository(db);
      const service = createEditorialService({
        requireStaff: () => Promise.resolve(staff),
        repository,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 100,
            retryAfterSeconds: 0,
          }),
      });
      const source = handoff("MOVIE", id);
      const provenance = source.candidate.title.mappings[0]!;
      const image = {
        owner: { kind: "TITLE", identity: source.candidate.title.identity },
        purpose: "POSTER",
        sourceType: "POSTER",
        providerAssetId: "/selected-fixture.jpg",
        sourceUrl: "https://image.tmdb.org/t/p/original/selected-fixture.jpg",
        width: 800,
        height: 1200,
        languageCode: "en",
        provenance,
      } as const;
      source.candidate.title.media = editorialField(
        [image, { ...image, providerAssetId: "/unselected.jpg" }],
        provenance,
      );
      const { draft } = await repository.create(staff, source, randomUUID());
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 7,
          edits: {
            ...draft.document.edits,
            changes: { title: { isAnime: editorialField(false, provenance) } },
            selectedMedia: [
              { key: mediaCandidateKey(image), purpose: "POSTER" },
            ],
          },
        },
        randomUUID(),
      );
      const checked = await service.review(
        { action: "review", id: draft.id, revision: saved.revision },
        randomUUID(),
      );
      expect(checked.review.errors).toEqual([]);
      const title = await service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      );
      const slot = await db.mediaAsset.findFirstOrThrow({
        where: { titleId: title.id },
        include: { versions: true },
      });
      expect(slot.versions).toHaveLength(1);
      const first = slot.versions[0]!;
      expect(first).toMatchObject({
        status: "PENDING",
        providerSourceUrl: image.sourceUrl,
      });
      expect(
        await dispatchCatalogueMedia(
          db,
          () => Promise.reject(new Error("queue unavailable")),
          [first.id],
        ),
      ).toMatchObject({ deferred: 1 });
      expect(
        await db.mediaAssetVersion.findUniqueOrThrow({
          where: { id: first.id },
        }),
      ).toMatchObject({
        status: "PENDING",
        dispatchAfter: expect.any(Date) as Date,
      });
      await db.mediaAssetVersion.update({
        where: { id: first.id },
        data: { dispatchAfter: new Date(0) },
      });
      const worker = harness.getWorker<Env>();
      await worker.scheduled({
        cron: mediaDispatchCron,
        scheduledTime: new Date(),
      });
      await expect
        .poll(
          async () =>
            (await service.mediaStatus(draft.id, randomUUID())).posterReady,
          { timeout: 15_000 },
        )
        .toBe(true);
      const queue = (await worker.getEnv()).CATALOGUE_MEDIA_QUEUE;
      await queue.send({ version: 1, operationId: first.id });
      expect(
        await db.mediaVariant.count({ where: { versionId: first.id } }),
      ).toBe(2);
      expect(
        await db.title.findUniqueOrThrow({ where: { id: title.id } }),
      ).toMatchObject({ publicationStatus: "DRAFT" });

      const select = (filename: string) =>
        db.$transaction((tx) =>
          reserveSelectedArtwork(tx, {
            titleId: title.id,
            purpose: "POSTER",
            sourceType: "POSTER",
            providerSourceUrl: `https://image.tmdb.org/t/p/original/${filename}.jpg`,
          }),
        );
      const latest = () =>
        db.mediaAssetVersion.findFirstOrThrow({
          where: { mediaAssetId: slot.id, selectionRevision: { not: null } },
        });
      await select("selected-fixture");
      expect((await latest()).id).toBe(first.id);
      let release!: () => void;
      const uploadGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      onUpload = () => uploadGate;
      try {
        await select("older-replacement");
        const older = await latest();
        await Promise.all([
          dispatchCatalogueMedia(
            db,
            async (messages) => {
              for (const message of messages) await queue.send(message);
            },
            [older.id],
          ),
          worker.scheduled({
            cron: mediaDispatchCron,
            scheduledTime: new Date(),
          }),
        ]);
        await expect
          .poll(
            async () =>
              (
                await db.mediaAssetVersion.findUniqueOrThrow({
                  where: { id: older.id },
                })
              ).status,
            { timeout: 10_000 },
          )
          .toBe("PROCESSING");
        await select("latest-replacement");
        const replacement = await latest();
        onUpload = undefined;
        release();
        await expect
          .poll(
            async () =>
              (
                await db.mediaAssetVersion.findUniqueOrThrow({
                  where: { id: older.id },
                })
              ).status,
            { timeout: 10_000 },
          )
          .toBe("READY");
        expect(
          await db.mediaAsset.findUniqueOrThrow({ where: { id: slot.id } }),
        ).toMatchObject({ currentVersionId: first.id });
        await worker.scheduled({
          cron: mediaDispatchCron,
          scheduledTime: new Date(),
        });
        await expect
          .poll(
            async () =>
              (
                await db.mediaAsset.findUniqueOrThrow({
                  where: { id: slot.id },
                })
              ).currentVersionId,
            { timeout: 10_000 },
          )
          .toBe(replacement.id);
        expect(
          await db.mediaAssetVersion.findUniqueOrThrow({
            where: { id: first.id },
          }),
        ).toMatchObject({ deleteAfter: expect.any(Date) as Date });
        await select("invalid-fixture");
        const failed = await latest();
        await worker.scheduled({
          cron: mediaDispatchCron,
          scheduledTime: new Date(),
        });
        await expect
          .poll(
            async () =>
              (await service.mediaStatus(draft.id, randomUUID())).items[0]
                ?.state,
            { timeout: 10_000 },
          )
          .toBe("FAILED");
        expect(
          await db.mediaAsset.findUniqueOrThrow({ where: { id: slot.id } }),
        ).toMatchObject({ currentVersionId: replacement.id });
        expect(
          await db.mediaAssetVersion.findUniqueOrThrow({
            where: { id: failed.id },
          }),
        ).toMatchObject({ failureRetryable: false });

        const tick = (cron: string) =>
          worker.scheduled({ cron, scheduledTime: new Date() });
        await tick(mediaCleanupCron);
        expect(
          await db.mediaAssetVersion.findUniqueOrThrow({
            where: { id: first.id },
          }),
        ).toMatchObject({ status: "READY" });
        await db.mediaAssetVersion.update({
          where: { id: first.id },
          data: { deleteAfter: new Date(0) },
        });
        const pauseSetting = process.env.MEDIA_MAINTENANCE_ENABLED;
        vi.stubEnv("MEDIA_MAINTENANCE_ENABLED", "false");
        try {
          await tick(mediaCleanupCron);
          expect(
            await db.mediaAssetVersion.findUniqueOrThrow({
              where: { id: first.id },
            }),
          ).toMatchObject({ status: "READY" });
        } finally {
          vi.stubEnv("MEDIA_MAINTENANCE_ENABLED", pauseSetting);
        }
        await tick(mediaCleanupCron);
        expect(
          await db.mediaAssetVersion.findUniqueOrThrow({
            where: { id: first.id },
          }),
        ).toMatchObject({ status: "DELETED" });
        expect(
          await db.mediaVariant.count({ where: { versionId: first.id } }),
        ).toBe(0);

        await select("interrupted-replacement");
        const interrupted = await latest();
        await db.mediaAssetVersion.update({
          where: { id: interrupted.id },
          data: { updatedAt: new Date(0) },
        });
        await tick(mediaCleanupCron);
        expect(await latest()).toMatchObject({ status: "PENDING" });
        await db.mediaAssetVersion.update({
          where: { id: interrupted.id },
          data: {
            status: "PROCESSING",
            claimExpiresAt: new Date(0),
            claimToken: randomUUID(),
            dispatchAfter: null,
          },
        });
        const deleting = await db.mediaAssetVersion.create({
          data: {
            mediaAssetId: slot.id,
            processingProfile: "poster",
            processingVersion: "v1",
            providerSourceUrl: interrupted.providerSourceUrl,
            status: "DELETING",
          },
        });
        const processingSetting = process.env.MEDIA_PROCESSING_ENABLED;
        vi.stubEnv("MEDIA_PROCESSING_ENABLED", "false");
        try {
          await tick(mediaReconciliationCron);
          expect(await latest()).toMatchObject({
            status: "PROCESSING",
            dispatchAfter: null,
          });
          expect(
            await db.mediaAssetVersion.findUniqueOrThrow({
              where: { id: deleting.id },
            }),
          ).toMatchObject({ status: "DELETING", claimToken: null });
        } finally {
          vi.stubEnv("MEDIA_PROCESSING_ENABLED", processingSetting);
        }
        await Promise.all([
          tick(mediaReconciliationCron),
          tick(mediaReconciliationCron),
        ]);
        expect((await latest()).dispatchAfter).not.toBeNull();
        await tick(mediaReconciliationCron);
        await tick(mediaDispatchCron);
        await expect
          .poll(
            async () =>
              (
                await db.mediaAsset.findUniqueOrThrow({
                  where: { id: slot.id },
                })
              ).currentVersionId,
            { timeout: 10_000 },
          )
          .toBe(interrupted.id);

        await tick(mediaReconciliationCron);
        expect(
          await db.mediaAssetVersion.findUniqueOrThrow({
            where: { id: deleting.id },
          }),
        ).toMatchObject({ status: "DELETED" });
        expect(
          await db.mediaAsset.findUniqueOrThrow({ where: { id: slot.id } }),
        ).toMatchObject({ currentVersionId: interrupted.id });
      } finally {
        onUpload = undefined;
        release();
      }
    }, 60_000);
    it("dead-letters unsupported media messages without executing them", async () => {
      const runtime = await harness
        .getWorker<Env & { DLQ_RECEIPTS: KVNamespace }>()
        .getEnv();
      const unsupported = { version: 2, operationId: randomUUID() };
      const queue: Queue<unknown> = runtime.CATALOGUE_MEDIA_QUEUE;
      await queue.send(unsupported);
      await expect
        .poll(() => runtime.DLQ_RECEIPTS.get("last-media", "json"), {
          timeout: 10_000,
        })
        .toEqual(unsupported);
    });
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
    it("delivers due title notifications and cleans up expired inbox rows on schedule", async () => {
      const startedAt = new Date("1971-06-01T00:00:00Z");
      const releaseDate = new Date("1971-06-15T00:00:00Z");
      const user = await db.user.create({
        data: {
          email: `release-cron-${randomUUID()}@example.test`,
          emailVerified: startedAt,
        },
      });
      try {
        const title = await db.title.create({
          data: {
            slug: `release-cron-${randomUUID()}`,
            title: "Scheduled release fixture",
            type: "GAME",
            publicationStatus: "PUBLISHED",
            reviewStatus: "APPROVED",
            primaryReleaseDate: releaseDate,
            createdAt: startedAt,
            game: { create: {} },
          },
        });
        try {
          await db.libraryEntry.create({
            data: {
              userId: user.id,
              titleId: title.id,
              status: "WANT_TO_PLAY",
              statusSince: startedAt,
            },
          });
          const expired = await db.notification.create({
            data: {
              type: "TITLE_RELEASED",
              titleId: title.id,
              recipientId: user.id,
              createdAt: new Date("1971-04-01T00:00:00Z"),
            },
          });
          const scheduledTime = new Date("1971-06-15T00:10:00Z");
          for (let run = 0; run < 2; run++) {
            await harness.getWorker().scheduled({
              cron: notificationMaintenanceCron,
              scheduledTime,
            });
          }
          const inbox = await db.notification.findMany({
            where: { recipientId: user.id },
          });
          expect(inbox).toHaveLength(1);
          expect(inbox[0]).toMatchObject({
            type: "TITLE_RELEASED",
            titleId: title.id,
          });
          expect(inbox[0]?.id).not.toBe(expired.id);
        } finally {
          await db.title.delete({ where: { id: title.id } });
        }
      } finally {
        await db.user.delete({ where: { id: user.id } });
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
    it("delivers an editorial proposal and saves the accepted overview into the unpublished catalogue", async () => {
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
      const proposedOverview = (
        await service.execute(
          { action: "status", draftId: f.draft.id },
          randomUUID(),
        )
      ).state!.proposal!.overview.text;
      expect(proposedOverview).toBeTruthy();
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
      const repository = createEditorialRepository(db);
      const resumed = await repository.get(f.staff, f.draft.id);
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
      const saved = await repository.save(
        f.staff,
        {
          id: resumed.id,
          revision: resumed.revision,
          currentStep: 7,
          edits: {
            ...resumed.document.edits,
            changes: {
              ...resumed.document.edits.changes,
              title: {
                ...resumed.document.edits.changes.title,
                isAnime: editorialField(
                  false,
                  resumed.document.source.title.mappings[0]!,
                ),
              },
            },
          },
        },
        randomUUID(),
      );
      const drafts = createEditorialService({
        repository,
        requireStaff: () => Promise.resolve(f.staff),
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 10,
            retryAfterSeconds: 0,
          }),
      });
      const checked = await drafts.review(
        { action: "review", id: saved.id, revision: saved.revision },
        randomUUID(),
      );
      expect(checked.review.errors).toEqual([]);
      const canonical = await drafts.submit(
        { action: "submit", id: saved.id, revision: checked.draft.revision },
        randomUUID(),
      );
      const title = await db.title.findUniqueOrThrow({
        where: { id: canonical.id },
      });
      expect(title.overview).toBe(proposedOverview);
      expect(title.publicationStatus).toBe("DRAFT");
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

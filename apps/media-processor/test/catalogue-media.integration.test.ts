import { randomUUID } from "node:crypto";
import { once } from "node:events";

import {
  catalogueObjectKey,
  CatalogueStorageError,
  type CatalogueR2Storage,
  type CatalogueUploadReceipt,
} from "@townhawll/storage/catalogue-r2";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  activateCatalogueMedia,
  listRetainedMediaVersions,
  rollbackCatalogueMedia,
} from "../src/activate-catalogue-media.js";
import { mediaRetentionDeadline } from "../src/media-retention.js";
import { createMediaExecutionServices } from "../src/execute-catalogue-media.js";
import { createMediaHttpServer } from "../src/http-server.js";
import { downloadSourceImage } from "../src/download-source.js";
import {
  cleanupCatalogueMedia,
  runMediaCleanupBatch,
} from "../src/cleanup-catalogue-media.js";
import {
  discoverMediaCleanupCandidates,
  listRecordArtworkCleanup,
} from "../src/media-cleanup-repository.js";
import {
  reconcileCatalogueMedia,
  reconcileInterruptedCatalogueMedia,
} from "../src/reconcile-catalogue-media.js";
import { finalizeMediaVersion } from "../src/catalogue-media-repository.js";
import {
  prepareCatalogueMedia,
  type CatalogueMediaRequest,
} from "../src/prepare-catalogue-media.js";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Catalogue media tests require a local *_test database.");
}

vi.mock("../src/download-source.js", () => ({ downloadSourceImage: vi.fn() }));
const download = vi.mocked(downloadSourceImage);
const sourceUrl = "https://image.tmdb.org/t/p/original/catalogue-fixture.png";
type Upload = CatalogueR2Storage["uploadObject"];

function fakeStorage(
  beforeUpload?: (input: Parameters<Upload>[0]) => Promise<void>,
) {
  type Head = NonNullable<
    Awaited<ReturnType<CatalogueR2Storage["inspectObject"]>>
  >;
  const objects = new Map<string, Head>();
  const uploadObject = vi.fn<Upload>(async (input) => {
    await beforeUpload?.(input);
    const existing = objects.get(input.key);
    const receipt = {
      objectKey: input.key,
      publicUrl: null,
      attempts: 1,
      durationMs: 0,
    };
    if (existing) {
      if (existing.contentHash !== input.contentHash)
        throw new CatalogueStorageError("verify", "CONTENT_CONFLICT");
      return {
        ...receipt,
        disposition: "reused",
        verification: "DOWNLOADED_SHA256",
      };
    }
    objects.set(input.key, {
      contentHash: input.contentHash,
      byteSize: input.byteSize,
      mimeType: input.mimeType,
      cacheControl: undefined,
    });
    return {
      ...receipt,
      disposition: "created",
      verification: "HEAD_METADATA",
    } satisfies CatalogueUploadReceipt;
  });
  const inspectObject = vi.fn<CatalogueR2Storage["inspectObject"]>((key) =>
    Promise.resolve(objects.get(key) ?? null),
  );
  const deleteObject = vi.fn<CatalogueR2Storage["deleteObject"]>((key) => {
    objects.delete(key);
    return Promise.resolve();
  });
  return { uploadObject, objects, inspectObject, deleteObject };
}

let db: typeof import("@townhawll/db").db;
let titleId: string;
let concurrentTitleId: string;
let seasonId: string;
let personId: string;
const activationTitles: string[] = [];

function poster() {
  return {
    operationId: randomUUID(),
    ownerType: "TITLE",
    ownerId: titleId,
    purpose: "POSTER",
    profile: "poster",
    profileVersion: "v1",
    sourceUrl,
  } as const satisfies CatalogueMediaRequest;
}

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

function storedVersion(id: string) {
  return db.mediaAssetVersion.findUniqueOrThrow({
    where: { id },
    include: { variants: { orderBy: { type: "asc" } }, asset: true },
  });
}

async function activationPoster() {
  const title = await db.title.create({
    data: {
      type: "MOVIE",
      slug: randomUUID(),
      title: "Poster activation test",
      movie: { create: {} },
    },
  });
  activationTitles.push(title.id);
  return { ...poster(), ownerId: title.id };
}

async function prepareActivation(
  input: CatalogueMediaRequest,
  expectedCurrentVersionId: string | null,
  storage = fakeStorage(),
) {
  const expectedLifecycleRevision =
    expectedCurrentVersionId === null
      ? 0
      : (await storedVersion(expectedCurrentVersionId)).asset.lifecycleRevision;
  const result = await prepareCatalogueMedia(db, input, storage);
  if (!result.ok) throw new Error(result.failure.code);
  const { ownerType, ownerId, mediaAssetId, mediaAssetVersionId } = result;
  return {
    ownerType,
    ownerId,
    mediaAssetId,
    mediaAssetVersionId,
    expectedCurrentVersionId,
    expectedLifecycleRevision,
  };
}

async function retainedArtwork(base: CatalogueMediaRequest) {
  const storage = fakeStorage();
  const first = await prepareActivation(base, null, storage);
  expect(await activateCatalogueMedia(db, first)).toMatchObject({
    outcome: "ACTIVATED",
  });
  const image = await sharp({
    create: { width: 140, height: 200, channels: 3, background: "#e73" },
  })
    .png()
    .toBuffer();
  download.mockResolvedValueOnce({
    ok: true,
    bytes: image,
    download: { attempts: 1, durationMs: 0, byteSize: image.length },
  });
  const second = await prepareActivation(
    {
      ...base,
      operationId: randomUUID(),
      sourceUrl: `${sourceUrl}?replacement`,
    },
    first.mediaAssetVersionId,
    storage,
  );
  const activated = await activateCatalogueMedia(db, second);
  if (!activated.ok) throw new Error(activated.code);
  const rollback = {
    ...first,
    expectedCurrentVersionId: second.mediaAssetVersionId,
    expectedLifecycleRevision: activated.lifecycleRevision,
  };
  return { first, second, storage, rollback };
}

async function retainedPoster() {
  const base = await activationPoster();
  return { base, ...(await retainedArtwork(base)) };
}

async function expireVersion(id: string, order = 0) {
  await db.mediaAssetVersion.update({
    where: { id },
    data: { deleteAfter: new Date(0), updatedAt: new Date(order) },
  });
}

describe.skipIf(!enabled)("catalogue media with PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    const [{ id: title }, { id: person }, { id: concurrentTitle }] =
      await Promise.all([
        db.title.create({
          data: {
            type: "SERIES",
            slug: randomUUID(),
            title: "Media integration test",
            series: { create: {} },
          },
        }),
        db.person.create({ data: { name: "Media integration test" } }),
        db.title.create({
          data: {
            type: "MOVIE",
            slug: randomUUID(),
            title: "Concurrent media integration test",
            movie: { create: {} },
          },
        }),
      ]);
    titleId = title;
    concurrentTitleId = concurrentTitle;
    personId = person;
    ({ id: seasonId } = await db.season.create({
      data: { seriesTitleId: titleId, seasonNumber: 1 },
    }));
    const bytes = await sharp({
      create: { width: 120, height: 180, channels: 3, background: "#37c" },
    })
      .png()
      .toBuffer();
    download.mockResolvedValue({
      ok: true,
      bytes,
      download: { attempts: 1, durationMs: 0, byteSize: bytes.length },
    });
  });

  afterAll(async () => {
    if (!db) return;
    const slots = {
      OR: [
        ...(titleId ? [{ titleId }] : []),
        ...(concurrentTitleId ? [{ titleId: concurrentTitleId }] : []),
        ...(seasonId ? [{ seasonId }] : []),
        ...(personId ? [{ personId }] : []),
        ...activationTitles.map((id) => ({ titleId: id })),
      ],
    };
    await db.mediaAsset.updateMany({
      where: slots,
      data: { currentVersionId: null },
    });
    await db.mediaAssetVersion.deleteMany({ where: { asset: slots } });
    await db.mediaAsset.deleteMany({ where: slots });
    if (seasonId) await db.season.delete({ where: { id: seasonId } });
    if (titleId) await db.title.delete({ where: { id: titleId } });
    if (concurrentTitleId)
      await db.title.delete({ where: { id: concurrentTitleId } });
    if (personId) await db.person.delete({ where: { id: personId } });
    await db.title.deleteMany({ where: { id: { in: activationTitles } } });
    await db.$disconnect();
  });

  it("runs a persisted operation over HTTP, claims it once and leaves it ready for separate activation", async () => {
    const input = await activationPoster();
    const asset = await db.mediaAsset.create({
      data: { titleId: input.ownerId, purpose: "POSTER", sourceType: "POSTER" },
    });
    await db.mediaAssetVersion.create({
      data: {
        id: input.operationId,
        mediaAssetId: asset.id,
        processingProfile: input.profile,
        processingVersion: input.profileVersion,
        providerSourceUrl: input.sourceUrl,
      },
    });
    const enteredUpload = barrier();
    const releaseUpload = barrier();
    const storage = fakeStorage(async () => {
      enteredUpload.resolve();
      await releaseUpload.promise;
    });
    const secret = "isolated-http-smoke-secret-00000000000";
    const { server, close } = createMediaHttpServer({
      secret,
      services: createMediaExecutionServices(db, storage),
    });
    server.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test listener.");
      const origin = `http://127.0.0.1:${address.port}`;
      const health = await fetch(origin + "/health");
      expect(health.status).toBe(200);
      await health.text();
      async function post(
        endpoint: string,
        input: object,
        authenticated = true,
      ) {
        const response = await fetch(origin + "/internal/media/" + endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authenticated && { authorization: `Bearer ${secret}` }),
          },
          body: JSON.stringify(input),
        });
        return {
          status: response.status,
          body: (await response.json()) as unknown,
        };
      }
      const request = { operationId: input.operationId };
      expect(await post("process", request, false)).toMatchObject({
        status: 401,
      });
      expect(
        await post("process", { operationId: randomUUID() }),
      ).toMatchObject({
        status: 404,
        body: { code: "OPERATION_NOT_FOUND" },
      });
      const first = post("process", request);
      await Promise.race([
        enteredUpload.promise,
        first.then((result) => {
          throw new Error(JSON.stringify(result));
        }),
      ]);
      try {
        expect(await post("process", request)).toMatchObject({
          status: 409,
          body: { outcome: "PROCESSING_IN_PROGRESS", retryable: true },
        });
      } finally {
        releaseUpload.resolve();
      }
      expect(await first).toMatchObject({
        status: 200,
        body: { outcome: "PREPARED" },
      });
      expect(await post("process", request)).toMatchObject({
        status: 200,
        body: { outcome: "ALREADY_COMPLETED" },
      });
      expect(storage.uploadObject).toHaveBeenCalledTimes(2);
      expect(
        await db.mediaAssetVersion.count({ where: { mediaAssetId: asset.id } }),
      ).toBe(1);
      const version = await storedVersion(input.operationId);
      expect(version).toMatchObject({
        status: "READY",
        activatedAt: null,
        asset: { currentVersionId: null },
      });
      expect(version.variants).toHaveLength(2);
      expect(
        await post("reconcile", {
          mediaAssetId: asset.id,
          mediaAssetVersionId: version.id,
        }),
      ).toMatchObject({
        status: 200,
        body: { outcome: "HEALTHY" },
      });
      expect(await post("cleanup", { limit: 1, dryRun: true })).toMatchObject({
        status: 200,
        body: { outcome: "DRY_RUN" },
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
    } finally {
      releaseUpload.resolve();
      expect(await close(500, 500)).toBe(true);
    }
  });

  it("serves retained previews and verifies rollback through authenticated HTTP", async () => {
    const { first, second, storage, rollback } = await retainedPoster();
    const initial = await storedVersion(first.mediaAssetVersionId);
    expect(initial.sourceWidth).toBeGreaterThan(0);
    expect(initial.sourceHeight).toBeGreaterThan(0);
    expect(initial.sourceByteSize).toBeGreaterThan(0n);
    const queued = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: first.mediaAssetId,
        processingProfile: "poster",
        processingVersion: "v1",
        selectionRevision: rollback.expectedLifecycleRevision,
        dispatchAfter: new Date(),
      },
    });
    const secret = "isolated-history-test-secret-0000000";
    const { server, close } = createMediaHttpServer({
      secret,
      services: createMediaExecutionServices(db, storage),
    });
    server.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing media server address.");
      const origin = `http://127.0.0.1:${address.port}`;
      async function post(action: string, body: unknown, authorized = true) {
        const response = await fetch(`${origin}/internal/media/${action}`, {
          method: "POST",
          body: JSON.stringify(body),
          headers: {
            "content-type": "application/json",
            ...(authorized && { authorization: `Bearer ${secret}` }),
          },
        });
        return {
          status: response.status,
          payload: (await response.json()) as unknown,
        };
      }
      const target = {
        mediaAssetId: first.mediaAssetId,
        ownerId: first.ownerId,
        ownerType: first.ownerType,
      };
      expect(await post("history", target, false)).toMatchObject({
        status: 401,
      });
      expect(await post("history", target)).toMatchObject({
        status: 200,
        payload: {
          history: [
            {
              id: first.mediaAssetVersionId,
              state: "RETAINED",
              canRollback: true,
              expiresAt: initial.deleteAfter!.toISOString(),
              variants: [{ type: "CARD" }, { type: "MASTER" }],
            },
          ],
        },
      });
      expect(
        await post("rollback", { ...rollback, expectedLifecycleRevision: 0 }),
      ).toMatchObject({ status: 409 });
      expect(await post("rollback", rollback)).toMatchObject({
        status: 200,
        payload: { outcome: "ROLLED_BACK" },
      });
      expect(await storedVersion(second.mediaAssetVersionId)).toMatchObject({
        asset: { currentVersionId: first.mediaAssetVersionId },
      });
      expect(await storedVersion(queued.id)).toMatchObject({
        selectionRevision: null,
        dispatchAfter: null,
      });
    } finally {
      expect(await close(500, 500)).toBe(true);
    }
  });

  it("rejects private artwork before reserving a version or writing public objects", async () => {
    const input = await activationPoster();
    const asset = await db.mediaAsset.create({
      data: {
        titleId: input.ownerId,
        purpose: "POSTER",
        sourceType: "POSTER",
        visibility: "PRIVATE",
      },
    });
    const storage = fakeStorage();
    const downloadsBefore = download.mock.calls.length;
    expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
      ok: false,
      failure: { code: "PRIVATE_MEDIA_NOT_SUPPORTED", retryable: false },
    });
    expect(download).toHaveBeenCalledTimes(downloadsBefore);
    expect(storage.uploadObject).not.toHaveBeenCalled();
    expect(
      await db.mediaAssetVersion.count({ where: { mediaAssetId: asset.id } }),
    ).toBe(0);
  });

  it("protects retained artwork, previews expiry, and cleans only the retired poster", async () => {
    const { base, first, second, storage, rollback } = await retainedPoster();
    const activeBefore = await storedVersion(second.mediaAssetVersionId);
    const old = await storedVersion(first.mediaAssetVersionId);
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      code: "WITHIN_RETENTION",
    });
    expect(await cleanupCatalogueMedia(db, second, { storage })).toMatchObject({
      code: "ACTIVE_VERSION",
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    await expireVersion(old.id);
    const expiring = await storedVersion(old.id);
    const dryRun = await runMediaCleanupBatch(db, {
      limit: 1,
      dryRun: true,
      storage,
    });
    expect(dryRun).toMatchObject({
      dryRun: true,
      discovered: 1,
      processed: 1,
      cleaned: 0,
      results: [{ outcome: "DRY_RUN", mediaAssetVersionId: old.id }],
    });
    expect(await storedVersion(old.id)).toEqual(expiring);
    expect(storage.inspectObject).not.toHaveBeenCalled();

    const cleaned = await cleanupCatalogueMedia(db, first, { storage });
    expect(cleaned).toMatchObject({
      ok: true,
      outcome: "CLEANED",
      objects: [{ outcome: "DELETED" }, { outcome: "DELETED" }],
    });
    const tombstone = await storedVersion(old.id);
    expect(tombstone).toMatchObject({
      status: "DELETED",
      claimToken: null,
      claimExpiresAt: null,
      variants: [],
    });
    expect(tombstone.deletedAt).toBeInstanceOf(Date);
    expect([...storage.objects.keys()].sort()).toEqual(
      activeBefore.variants.map(({ objectKey }) => objectKey).sort(),
    );
    expect(await storedVersion(activeBefore.id)).toEqual(activeBefore);
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "VERSION_NOT_READY",
    });
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      outcome: "ALREADY_CLEANED",
    });
    expect(await prepareCatalogueMedia(db, base, storage)).toMatchObject({
      failure: { code: "VERSION_REMOVED_FROM_PROCESSING" },
    });
    expect(storage.deleteObject).toHaveBeenCalledTimes(2);
  });

  it("lists inactive versions for one record and retries its partial deletion without affecting active variants", async () => {
    const { base, first, second, storage } = await retainedPoster();
    const outside = await activationPoster();
    const target = { ...first, titleId: base.ownerId };
    expect(await listRecordArtworkCleanup(db, base.ownerId)).toMatchObject([
      {
        versionId: first.mediaAssetVersionId,
        state: "RETAINED",
        blocked: "WITHIN_RETENTION",
      },
    ]);
    expect(await listRecordArtworkCleanup(db, outside.ownerId)).toEqual([]);
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({ code: "WITHIN_RETENTION" });
    await expect(
      cleanupCatalogueMedia(
        db,
        { ...second, titleId: base.ownerId },
        { storage },
      ),
    ).resolves.toMatchObject({ code: "ACTIVE_VERSION" });
    await expect(
      cleanupCatalogueMedia(
        db,
        { ...target, titleId: outside.ownerId },
        { storage },
      ),
    ).resolves.toMatchObject({ code: "ARTWORK_OUTSIDE_RECORD" });
    expect(storage.deleteObject).not.toHaveBeenCalled();

    await expireVersion(first.mediaAssetVersionId);
    const inventory = await listRecordArtworkCleanup(db, base.ownerId);
    expect(inventory?.[0]).toMatchObject({ state: "EXPIRED", blocked: null });
    expect(Number(inventory?.[0]?.knownBytes)).toBeGreaterThan(0);
    storage.deleteObject.mockRejectedValueOnce(
      new CatalogueStorageError("delete", "REQUEST_TIMEOUT", true),
    );
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({
      ok: false,
      outcome: "PARTIAL",
      retryable: true,
    });
    expect(await storedVersion(first.mediaAssetVersionId)).toMatchObject({
      status: "DELETING",
      claimToken: null,
    });
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({ outcome: "CLEANED" });
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({ outcome: "ALREADY_CLEANED" });
    expect(await listRecordArtworkCleanup(db, base.ownerId)).toEqual([]);
    const active = await storedVersion(second.mediaAssetVersionId);
    expect(active.asset.currentVersionId).toBe(active.id);
    expect([...storage.objects.keys()].sort()).toEqual(
      active.variants.map(({ objectKey }) => objectKey).sort(),
    );
  });

  it("refuses scoped deletion of a portrait credited to another catalogue record", async () => {
    const first = await activationPoster(),
      second = await activationPoster();
    const person = await db.person.create({
      data: { name: "Shared portrait" },
    });
    const asset = await db.mediaAsset.create({
      data: {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
      },
    });
    const retired = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: asset.id,
        processingProfile: "portrait",
        processingVersion: "v1",
        providerSourceUrl: sourceUrl,
        status: "READY",
        activatedAt: new Date(0),
        replacedAt: new Date(1),
        deleteAfter: new Date(2),
      },
    });
    try {
      await db.credit.createMany({
        data: [first, second].map(({ ownerId }) => ({
          titleId: ownerId,
          personId: person.id,
          type: "CAST",
        })),
      });
      const storage = fakeStorage();
      await expect(
        listRecordArtworkCleanup(db, first.ownerId),
      ).resolves.toMatchObject([
        { versionId: retired.id, blocked: "SHARED_ARTWORK" },
      ]);
      await expect(
        cleanupCatalogueMedia(
          db,
          {
            titleId: first.ownerId,
            mediaAssetId: asset.id,
            mediaAssetVersionId: retired.id,
          },
          { storage },
        ),
      ).resolves.toMatchObject({ code: "SHARED_ARTWORK" });
      expect(storage.deleteObject).not.toHaveBeenCalled();
    } finally {
      await db.mediaAssetVersion.delete({ where: { id: retired.id } });
      await db.mediaAsset.delete({ where: { id: asset.id } });
      await db.credit.deleteMany({ where: { personId: person.id } });
      await db.person.delete({ where: { id: person.id } });
    }
  });

  it("rechecks a replacement that starts while scoped cleanup is inspecting objects", async () => {
    const { base, first, second, storage } = await retainedPoster();
    await expireVersion(first.mediaAssetVersionId);
    const pendingId = randomUUID();
    const target = { ...first, titleId: base.ownerId };
    const inspect = storage.inspectObject.getMockImplementation()!;
    storage.inspectObject.mockImplementationOnce(async (key) => {
      await db.mediaAssetVersion.create({
        data: {
          id: pendingId,
          mediaAssetId: target.mediaAssetId,
          status: "PENDING",
          processingVersion: "v1",
          processingProfile: "poster",
          providerSourceUrl: sourceUrl,
          selectionRevision: second.expectedLifecycleRevision,
          dispatchAfter: new Date(),
        },
      });
      return inspect(key);
    });
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({
      code: "CLEANUP_CLAIM_LOST",
      retryable: true,
    });
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({
      code: "REPLACEMENT_PENDING",
      retryable: true,
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(
      (await storedVersion(second.mediaAssetVersionId)).asset.currentVersionId,
    ).toBe(second.mediaAssetVersionId);
    await db.mediaAssetVersion.delete({ where: { id: pendingId } });
    await expect(
      cleanupCatalogueMedia(db, target, { storage }),
    ).resolves.toMatchObject({ outcome: "CLEANED" });
  });

  it("continues a batch after partial deletion and reconciliation resumes the remaining object", async () => {
    const one = await retainedPoster();
    const two = await retainedPoster();
    await expireVersion(one.first.mediaAssetVersionId, 1);
    await expireVersion(two.first.mediaAssetVersionId, 2);
    const candidates = await discoverMediaCleanupCandidates(db, 1);
    expect(candidates).toMatchObject([
      {
        mediaAssetId: one.first.mediaAssetId,
        mediaAssetVersionId: one.first.mediaAssetVersionId,
      },
    ]);
    expect(
      await discoverMediaCleanupCandidates(db, 1, candidates[0]!.cursor),
    ).toMatchObject([{ mediaAssetVersionId: two.first.mediaAssetVersionId }]);
    const failedKey = (await storedVersion(one.first.mediaAssetVersionId))
      .variants[1]!.objectKey;
    const unifiedStorage = {
      inspectObject: (key: string) =>
        one.storage.objects.has(key)
          ? one.storage.inspectObject(key)
          : two.storage.inspectObject(key),
      deleteObject: (key: string) =>
        key === failedKey
          ? Promise.reject(
              new CatalogueStorageError("delete", "REQUEST_TIMEOUT", true),
            )
          : one.storage.objects.has(key)
            ? one.storage.deleteObject(key)
            : two.storage.deleteObject(key),
    };
    expect(
      await runMediaCleanupBatch(db, { limit: 2, storage: unifiedStorage }),
    ).toMatchObject({
      discovered: 2,
      cleaned: 1,
      partial: 1,
      retryableFailures: 1,
      deletedObjects: 3,
    });
    expect(
      (await storedVersion(one.first.mediaAssetVersionId)).variants,
    ).toHaveLength(2);
    expect(
      await rollbackCatalogueMedia(db, one.rollback, one.storage),
    ).toMatchObject({ code: "VERSION_NOT_READY" });
    expect(
      await reconcileCatalogueMedia(db, one.first, {
        recover: true,
        storage: one.storage,
      }),
    ).toMatchObject({ outcome: "CLEANUP_RESUMED" });
    expect(await storedVersion(one.first.mediaAssetVersionId)).toMatchObject({
      status: "DELETED",
      variants: [],
    });
    expect(one.storage.objects.size).toBe(2);
  });

  it.each(["scoped", "legacy"] as const)(
    "protects newly shared portraits in both scheduled recovery paths (%s)",
    async (reservation) => {
      const person = await db.person.create({
        data: { name: "Portrait cleanup recovery" },
      });
      const { ownerId: originalTitleId } = await activationPoster();
      const { ownerId: otherTitleId } = await activationPoster();
      await db.credit.create({
        data: { personId: person.id, titleId: originalTitleId, type: "CAST" },
      });
      try {
        const { first, second, storage } = await retainedArtwork({
          ...poster(),
          ownerType: "PERSON",
          ownerId: person.id,
          purpose: "PERSON_IMAGE",
          profile: "portrait",
        });
        const retired = await storedVersion(first.mediaAssetVersionId);
        await expireVersion(retired.id);
        storage.deleteObject.mockRejectedValueOnce(
          new CatalogueStorageError("delete", "REQUEST_TIMEOUT", true),
        );
        const target =
          reservation === "scoped"
            ? { ...first, titleId: originalTitleId }
            : first;
        await expect(
          cleanupCatalogueMedia(db, target, { storage }),
        ).resolves.toMatchObject({
          outcome: "FAILED",
          code: "REQUEST_TIMEOUT",
        });
        expect(await storedVersion(retired.id)).toMatchObject({
          status: "DELETING",
          cleanupTitleId: reservation === "scoped" ? originalTitleId : null,
        });
        const otherCredit = await db.credit.create({
          data: { personId: person.id, titleId: otherTitleId, type: "CAST" },
        });
        const remaining = [...storage.objects.keys()];
        const reconciliation = {
          recoverProcessing: false,
          signal: new AbortController().signal,
          storage,
        };
        storage.deleteObject.mockClear();
        await expect(
          runMediaCleanupBatch(db, { storage }),
        ).resolves.toMatchObject({
          results: [{ code: "SHARED_ARTWORK" }],
        });
        await expect(
          reconcileInterruptedCatalogueMedia(db, reconciliation),
        ).resolves.toMatchObject({
          processed: 1,
          resumedCleanup: 0,
          failed: 1,
        });
        expect(storage.deleteObject).not.toHaveBeenCalled();
        expect([...storage.objects.keys()]).toEqual(remaining);

        if (reservation === "scoped") {
          await db.credit.deleteMany({
            where: { personId: person.id, titleId: originalTitleId },
          });
          await expect(
            runMediaCleanupBatch(db, { storage }),
          ).resolves.toMatchObject({
            results: [{ code: "ARTWORK_OUTSIDE_RECORD" }],
          });
          await expect(
            cleanupCatalogueMedia(
              db,
              { ...first, titleId: otherTitleId },
              { storage },
            ),
          ).resolves.toMatchObject({ code: "ARTWORK_OUTSIDE_RECORD" });
          expect(storage.deleteObject).not.toHaveBeenCalled();
          await db.credit.create({
            data: {
              personId: person.id,
              titleId: originalTitleId,
              type: "CAST",
            },
          });
        }
        await db.credit.delete({ where: { id: otherCredit.id } });
        await expect(
          reconcileInterruptedCatalogueMedia(db, reconciliation),
        ).resolves.toMatchObject({
          processed: 1,
          resumedCleanup: 1,
          failed: 0,
        });
        expect(await storedVersion(retired.id)).toMatchObject({
          status: "DELETED",
          variants: [],
        });
        expect([...storage.objects.keys()].sort()).toEqual(
          (await storedVersion(second.mediaAssetVersionId)).variants
            .map(({ objectKey }) => objectKey)
            .sort(),
        );
      } finally {
        const slot = { personId: person.id };
        await db.mediaAsset.updateMany({
          where: slot,
          data: { currentVersionId: null },
        });
        await db.mediaAssetVersion.deleteMany({ where: { asset: slot } });
        await db.mediaAsset.deleteMany({ where: slot });
        await db.credit.deleteMany({ where: slot });
        await db.person.delete({ where: { id: person.id } });
      }
    },
  );

  it("defers both scheduled recovery paths while a replacement is pending", async () => {
    const { base, first, second, storage } = await retainedPoster();
    await expireVersion(first.mediaAssetVersionId);
    storage.deleteObject.mockRejectedValueOnce(
      new CatalogueStorageError("delete", "REQUEST_TIMEOUT", true),
    );
    await expect(
      cleanupCatalogueMedia(
        db,
        { ...first, titleId: base.ownerId },
        { storage },
      ),
    ).resolves.toMatchObject({ outcome: "PARTIAL" });
    const candidate = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: first.mediaAssetId,
        status: "PENDING",
        processingVersion: "v1",
        processingProfile: "poster",
        providerSourceUrl: sourceUrl,
        selectionRevision: second.expectedLifecycleRevision,
        dispatchAfter: new Date(),
      },
    });
    const reconciliation = {
      recoverProcessing: false,
      signal: new AbortController().signal,
      storage,
    };
    storage.deleteObject.mockClear();
    await expect(runMediaCleanupBatch(db, { storage })).resolves.toMatchObject({
      results: [{ code: "REPLACEMENT_PENDING", retryable: true }],
    });
    await expect(
      reconcileInterruptedCatalogueMedia(db, reconciliation),
    ).resolves.toMatchObject({ processed: 1, resumedCleanup: 0, failed: 1 });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(await storedVersion(first.mediaAssetVersionId)).toMatchObject({
      status: "DELETING",
      cleanupTitleId: base.ownerId,
    });

    await db.mediaAssetVersion.delete({ where: { id: candidate.id } });
    await expect(runMediaCleanupBatch(db, { storage })).resolves.toMatchObject({
      cleaned: 1,
      deletedObjects: 1,
    });
    expect(
      (await storedVersion(second.mediaAssetVersionId)).asset.currentVersionId,
    ).toBe(second.mediaAssetVersionId);
  });

  it("uses exact version keys and stops on malformed, foreign or conflicting objects", async () => {
    const { first, second, storage } = await retainedPoster();
    await expireVersion(first.mediaAssetVersionId);
    const old = await storedVersion(first.mediaAssetVersionId);
    const row = old.variants[0]!;
    await db.mediaVariant.update({
      where: { id: row.id },
      data: { objectKey: "users/unrelated.webp" },
    });
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      code: "OBJECT_OWNERSHIP_CONFLICT",
    });
    const foreign = (await storedVersion(second.mediaAssetVersionId))
      .variants[0]!;
    await db.mediaVariant.update({
      where: { id: foreign.id },
      data: { objectKey: row.objectKey },
    });
    await db.mediaVariant.delete({ where: { id: row.id } });
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      code: "OBJECT_OWNERSHIP_CONFLICT",
    });
    await db.mediaVariant.update({
      where: { id: foreign.id },
      data: { objectKey: foreign.objectKey },
    });
    // Change metadata at the exact unrecorded deterministic key. The valid
    // second object must be preserved when preflight finds this conflict.
    storage.objects.set(row.objectKey, {
      ...storage.objects.get(row.objectKey)!,
      mimeType: "application/octet-stream",
    });
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      code: "STORAGE_OBJECT_CONFLICT",
      retryable: false,
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("deletes a permanently failed partial upload after grace, including an unrecorded variant", async () => {
    const input = await activationPoster();
    const storage = fakeStorage();
    storage.uploadObject
      .mockImplementationOnce(storage.uploadObject.getMockImplementation()!)
      .mockRejectedValueOnce(
        new CatalogueStorageError("upload", "STORAGE_FORBIDDEN"),
      );
    await prepareCatalogueMedia(db, input, storage);
    const version = await storedVersion(input.operationId);
    const target = {
      mediaAssetId: version.mediaAssetId,
      mediaAssetVersionId: version.id,
    };
    expect(await cleanupCatalogueMedia(db, target, { storage })).toMatchObject({
      code: "WITHIN_FAILURE_GRACE",
    });
    expect(storage.objects.size).toBe(1);
    await db.mediaVariant.deleteMany({ where: { versionId: version.id } });
    await db.mediaAssetVersion.update({
      where: { id: version.id },
      data: { updatedAt: new Date(0) },
    });
    expect(await cleanupCatalogueMedia(db, target, { storage })).toMatchObject({
      outcome: "CLEANED",
      objects: [{ outcome: "ALREADY_ABSENT" }, { outcome: "DELETED" }],
    });
    expect(storage.objects.size).toBe(0);
  });

  it("fences concurrent cleanup and does not authorize stale finalization after claim takeover", async () => {
    const { first, second, storage, rollback } = await retainedPoster();
    await expireVersion(first.mediaAssetVersionId);
    const entered = barrier();
    const resume = barrier();
    const deleteObject = storage.deleteObject.getMockImplementation()!;
    storage.deleteObject.mockImplementationOnce(async (...args) => {
      entered.resolve();
      await resume.promise;
      await deleteObject(...args);
    });
    const pending = cleanupCatalogueMedia(db, first, { storage });
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error("Cleanup did not reach storage");
        }),
      ]);
      expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject(
        { code: "CLEANUP_IN_PROGRESS" },
      );
      expect(await activateCatalogueMedia(db, first)).toMatchObject({
        code: "VERSION_NOT_READY",
      });
      expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject(
        { code: "VERSION_NOT_READY" },
      );
      await db.mediaAssetVersion.update({
        where: { id: first.mediaAssetVersionId },
        data: { claimExpiresAt: new Date(0) },
      });
      expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject(
        { outcome: "CLEANED" },
      );
    } finally {
      resume.resolve();
    }
    expect(await pending).toMatchObject({ code: "CLEANUP_CLAIM_LOST" });
    expect(
      (await storedVersion(second.mediaAssetVersionId)).asset.currentVersionId,
    ).toBe(second.mediaAssetVersionId);
  });

  it("recovers after PostgreSQL finalization fails following actual object deletion", async () => {
    const { first, storage } = await retainedPoster();
    await expireVersion(first.mediaAssetVersionId);
    const suffix = randomUUID().replaceAll("-", "");
    const trigger = `cleanup_${suffix}`;
    await db.$executeRawUnsafe(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.id = '${first.mediaAssetVersionId}' AND NEW.status = 'DELETED' THEN
        RAISE EXCEPTION 'test cleanup finalization failure'; END IF; RETURN NEW; END $$`);
    try {
      await db.$executeRawUnsafe(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON media_asset_versions
        FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject(
        { code: "FINALIZATION_FAILED", retryable: true },
      );
      const pending = await storedVersion(first.mediaAssetVersionId);
      expect(pending.status).toBe("DELETING");
      expect(pending.variants).toHaveLength(2);
      expect(storage.objects.size).toBe(2);
    } finally {
      await db.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS ${trigger} ON media_asset_versions`,
      );
      await db.$executeRawUnsafe(`DROP FUNCTION ${trigger}()`);
    }
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      outcome: "CLEANED",
      objects: [{ outcome: "ALREADY_ABSENT" }, { outcome: "ALREADY_ABSENT" }],
    });
  });

  it("reconciles uploads without database variants and protects abandoned processing writes", async () => {
    const input = await activationPoster();
    const storage = fakeStorage();
    const prepared = await prepareActivation(input, null, storage);
    const target = {
      mediaAssetId: prepared.mediaAssetId,
      mediaAssetVersionId: prepared.mediaAssetVersionId,
    };
    const claim = randomUUID();
    await db.mediaVariant.deleteMany({
      where: { versionId: target.mediaAssetVersionId },
    });
    await db.mediaAssetVersion.update({
      where: { id: target.mediaAssetVersionId },
      data: {
        status: "PROCESSING",
        claimToken: claim,
        claimExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect(await cleanupCatalogueMedia(db, target, { storage })).toMatchObject({
      code: "PROCESSING_IN_PROGRESS",
    });
    await db.mediaAssetVersion.update({
      where: { id: target.mediaAssetVersionId },
      data: { claimExpiresAt: new Date(0) },
    });
    expect(await cleanupCatalogueMedia(db, target, { storage })).toMatchObject({
      code: "ABANDONED_WRITE_UNCERTAIN",
    });
    await expect(
      finalizeMediaVersion(db, {
        id: target.mediaAssetVersionId,
        token: claim,
        profile: "poster",
        variants: [],
      }),
    ).rejects.toMatchObject({ code: "CLAIM_LOST" });
    expect(
      await reconcileCatalogueMedia(db, target, { storage }),
    ).toMatchObject({
      outcome: "RECOVERABLE",
      cleanupBlocked: true,
      objects: [{ state: "VERIFIED" }, { state: "VERIFIED" }],
    });
    expect(
      await reconcileCatalogueMedia(db, target, { storage, recover: true }),
    ).toMatchObject({ outcome: "RECOVERED", cleanupBlocked: true });
    expect(await storedVersion(target.mediaAssetVersionId)).toMatchObject({
      status: "READY",
      cleanupBlocked: true,
    });
    expect(storage.objects.size).toBe(2);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("reports missing active files and blocks activation of a damaged prepared version", async () => {
    const { base, second, storage } = await retainedPoster();
    const candidate = await prepareActivation(
      { ...base, operationId: randomUUID() },
      second.mediaAssetVersionId,
      storage,
    );
    const prepared = await storedVersion(candidate.mediaAssetVersionId);
    const active = await storedVersion(second.mediaAssetVersionId);
    storage.objects.delete(prepared.variants[0]!.objectKey);
    expect(
      await reconcileCatalogueMedia(db, candidate, { storage }),
    ).toMatchObject({
      outcome: "INTEGRITY_FAILURE",
      active: false,
      code: "STORAGE_OBJECT_MISSING",
    });
    expect(await activateCatalogueMedia(db, candidate)).toMatchObject({
      code: "VERSION_INCOMPLETE",
    });
    storage.objects.delete(active.variants[0]!.objectKey);
    expect(
      await reconcileCatalogueMedia(db, second, { storage }),
    ).toMatchObject({
      outcome: "INTEGRITY_FAILURE",
      active: true,
      code: "STORAGE_OBJECT_MISSING",
    });
    expect(await storedVersion(active.id)).toMatchObject({
      status: "READY",
      asset: { currentVersionId: active.id },
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("honors cancellation, then safely resumes a single-variant deletion", async () => {
    const input = {
      ...(await activationPoster()),
      purpose: "HERO_ART",
      profile: "hero",
    } as const;
    const storage = fakeStorage();
    const first = await prepareActivation(input, null, storage);
    await activateCatalogueMedia(db, first);
    const second = await prepareActivation(
      { ...input, operationId: randomUUID() },
      first.mediaAssetVersionId,
      storage,
    );
    await activateCatalogueMedia(db, second);
    await expireVersion(first.mediaAssetVersionId);
    const controller = new AbortController();
    storage.deleteObject.mockImplementationOnce((_key, signal) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      return Promise.reject(new CatalogueStorageError("delete", "CANCELLED"));
    });
    expect(
      await cleanupCatalogueMedia(db, first, {
        storage,
        signal: controller.signal,
      }),
    ).toMatchObject({
      code: "CANCELLED",
      retryable: true,
    });
    expect(await storedVersion(first.mediaAssetVersionId)).toMatchObject({
      status: "DELETING",
    });
    expect(await cleanupCatalogueMedia(db, first, { storage })).toMatchObject({
      outcome: "CLEANED",
      objects: [{ type: "OPTIMIZED", outcome: "DELETED" }],
    });
    expect(storage.objects.size).toBe(1);
    expect(
      (await storedVersion(second.mediaAssetVersionId)).asset.currentVersionId,
    ).toBe(second.mediaAssetVersionId);
  });

  it("protects prepared and retryable versions and retires never-claimed abandoned work", async () => {
    const input = await activationPoster();
    const storage = fakeStorage();
    const prepared = await prepareActivation(input, null, storage);
    expect(
      await cleanupCatalogueMedia(db, prepared, { storage }),
    ).toMatchObject({ code: "VERSION_PROTECTED" });
    const unresolved = { ...input, operationId: randomUUID() };
    download.mockResolvedValueOnce({
      ok: false,
      failure: { stage: "download", code: "DOWNLOAD_TIMEOUT", retryable: true },
      download: { durationMs: 0, attempts: 2 },
    });
    expect(await prepareCatalogueMedia(db, unresolved, storage)).toMatchObject({
      failure: { retryable: true },
    });
    await db.mediaAssetVersion.update({
      where: { id: unresolved.operationId },
      data: { updatedAt: new Date(0) },
    });
    expect(
      await cleanupCatalogueMedia(
        db,
        { ...prepared, mediaAssetVersionId: unresolved.operationId },
        { storage },
      ),
    ).toMatchObject({ code: "PROCESSING_RETRY_AVAILABLE" });
    const pending = { ...input, operationId: randomUUID() };
    await db.mediaAssetVersion.create({
      data: {
        id: pending.operationId,
        mediaAssetId: prepared.mediaAssetId,
        processingProfile: "poster",
        processingVersion: "v1",
        providerSourceUrl: pending.sourceUrl,
        updatedAt: new Date(0),
      },
    });
    expect(
      await cleanupCatalogueMedia(
        db,
        { ...prepared, mediaAssetVersionId: pending.operationId },
        { storage },
      ),
    ).toMatchObject({
      outcome: "CLEANED",
      objects: [{ outcome: "ALREADY_ABSENT" }, { outcome: "ALREADY_ABSENT" }],
    });
    expect(await prepareCatalogueMedia(db, pending, storage)).toMatchObject({
      failure: { code: "VERSION_REMOVED_FROM_PROCESSING" },
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("persists actual CARD and MASTER dimensions and hashes and replays completed work", async () => {
    const input = poster();
    const storage = fakeStorage();
    const result = await prepareCatalogueMedia(db, input, storage);
    if (!result.ok) throw new Error(result.failure.code);
    const version = await storedVersion(input.operationId);
    expect(version).toMatchObject({
      status: "READY",
      providerSourceUrl: sourceUrl,
      processingProfile: "poster",
      processingVersion: "v1",
      claimToken: null,
      claimExpiresAt: null,
      asset: { titleId, purpose: "POSTER", currentVersionId: null },
    });
    expect(version.sourceByteSize).toBe(BigInt(result.sourceByteSize!));
    expect(version.variants.map(({ type }) => type)).toEqual([
      "CARD",
      "MASTER",
    ]);
    for (const variant of version.variants) {
      expect(variant).toMatchObject({
        width: 120,
        height: 180,
        mimeType: "image/webp",
        versionId: version.id,
      });
      const call = storage.uploadObject.mock.calls.find(
        ([payload]) => payload.key === variant.objectKey,
      );
      expect(variant.byteSize).toBe(BigInt(call![0].bytes.length));
      expect(variant.contentHash).toBe(call![0].contentHash);
    }
    const replay = await prepareCatalogueMedia(db, input, storage);
    expect(replay).toMatchObject({
      ok: true,
      reused: true,
      variants: result.variants,
    });
    expect(storage.uploadObject).toHaveBeenCalledTimes(2);
  });

  it("supports title heroes, season posters and person portraits", async () => {
    const storage = fakeStorage();
    const requests: CatalogueMediaRequest[] = [
      { ...poster(), purpose: "HERO_ART", profile: "hero" },
      { ...poster(), ownerType: "SEASON", ownerId: seasonId },
      {
        ...poster(),
        ownerType: "PERSON",
        ownerId: personId,
        purpose: "PERSON_IMAGE",
        profile: "portrait",
      },
    ];
    for (const request of requests) {
      const result = await prepareCatalogueMedia(db, request, storage);
      expect(result).toMatchObject({ ok: true, versionStatus: "READY" });
      const { asset, variants } = await storedVersion(request.operationId);
      expect(asset).toMatchObject({
        purpose: request.purpose,
        currentVersionId: null,
        titleId: request.ownerType === "TITLE" ? request.ownerId : null,
        seasonId: request.ownerType === "SEASON" ? request.ownerId : null,
        personId: request.ownerType === "PERSON" ? request.ownerId : null,
      });
      expect(variants.map(({ type }) => type)).toEqual(
        request.profile === "poster" ? ["CARD", "MASTER"] : ["OPTIMIZED"],
      );
      const initial = {
        ownerType: request.ownerType,
        ownerId: request.ownerId,
        mediaAssetId: asset.id,
        mediaAssetVersionId: request.operationId,
        expectedCurrentVersionId: null,
        expectedLifecycleRevision: 0,
      };
      expect(await activateCatalogueMedia(db, initial)).toMatchObject({
        ok: true,
        outcome: "ACTIVATED",
      });
      const next = await prepareActivation(
        { ...request, operationId: randomUUID() },
        request.operationId,
        storage,
      );
      expect(await activateCatalogueMedia(db, next)).toMatchObject({
        ok: true,
        outcome: "REPLACED",
      });
      expect(
        await rollbackCatalogueMedia(
          db,
          {
            ...initial,
            expectedCurrentVersionId: next.mediaAssetVersionId,
            expectedLifecycleRevision: 2,
          },
          storage,
        ),
      ).toMatchObject({ ok: true, outcome: "ROLLED_BACK" });
    }
  });

  it("restores a retained poster without creating objects, then rejects expiry and stale requests after the pointer cycles", async () => {
    const { base, first, second, storage, rollback } = await retainedPoster();
    const before = await storedVersion(first.mediaAssetVersionId);
    const secondBefore = await storedVersion(second.mediaAssetVersionId);
    expect(before.replacedAt).toEqual(secondBefore.activatedAt);
    expect(before.deleteAfter).toEqual(
      mediaRetentionDeadline(before.replacedAt!),
    );
    expect(before.variants[0]?.contentHash).not.toBe(
      secondBefore.variants[0]?.contentHash,
    );
    expect(await listRetainedMediaVersions(db, rollback)).toMatchObject({
      lifecycleRevision: 2,
      versions: [
        {
          id: before.id,
          state: "RETAINED",
          canRollback: true,
          expiresAt: before.deleteAfter,
        },
      ],
    });
    const downloadCount = download.mock.calls.length;
    const restored = await rollbackCatalogueMedia(db, rollback, storage);
    if (!restored.ok) throw new Error(restored.code);
    expect(restored).toMatchObject({
      outcome: "ROLLED_BACK",
      currentVersionId: before.id,
      lifecycleRevision: 3,
    });
    expect(await storedVersion(before.id)).toMatchObject({
      activatedAt: before.activatedAt,
      replacedAt: null,
      deleteAfter: null,
      variants: before.variants,
    });
    expect(await storedVersion(secondBefore.id)).toMatchObject({
      replacedAt: restored.operationAt,
      deleteAfter: mediaRetentionDeadline(restored.operationAt!),
      variants: secondBefore.variants,
    });
    expect(storage.inspectObject).toHaveBeenCalledTimes(2);
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      outcome: "ALREADY_ACTIVE",
      operationAt: null,
      lifecycleRevision: 3,
    });
    expect(storage.inspectObject).toHaveBeenCalledTimes(2);
    expect(storage.uploadObject).toHaveBeenCalledTimes(4);
    expect(storage.objects.size).toBe(4);
    expect(download.mock.calls).toHaveLength(downloadCount);
    expect(
      await db.mediaAssetVersion.count({
        where: { mediaAssetId: first.mediaAssetId },
      }),
    ).toBe(2);

    // Return the pointer to version 2, then attempt the original rollback from revision 2.
    const reverse = {
      ...second,
      expectedCurrentVersionId: before.id,
      expectedLifecycleRevision: 3,
    };
    expect(await rollbackCatalogueMedia(db, reverse, storage)).toMatchObject({
      outcome: "ROLLED_BACK",
      lifecycleRevision: 4,
    });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "CURRENT_VERSION_CHANGED",
      retryable: false,
    });

    const third = await prepareActivation(
      { ...base, operationId: randomUUID() },
      secondBefore.id,
      storage,
    );
    expect(await activateCatalogueMedia(db, third)).toMatchObject({
      outcome: "REPLACED",
      lifecycleRevision: 5,
    });
    const retired = await storedVersion(secondBefore.id);
    await db.mediaAssetVersion.update({
      where: { id: before.id },
      data: { deleteAfter: new Date(0) },
    });
    expect(
      await rollbackCatalogueMedia(
        db,
        {
          ...rollback,
          expectedCurrentVersionId: third.mediaAssetVersionId,
          expectedLifecycleRevision: 5,
        },
        storage,
      ),
    ).toMatchObject({ code: "RETENTION_EXPIRED", retryable: false });
    expect(await listRetainedMediaVersions(db, rollback)).toMatchObject({
      versions: [
        { id: secondBefore.id, state: "RETAINED", canRollback: true },
        { id: before.id, state: "EXPIRED", canRollback: false, remainingMs: 0 },
      ],
    });
    expect((await storedVersion(secondBefore.id)).deleteAfter).toEqual(
      retired.deleteAfter,
    );
    expect((await storedVersion(before.id)).variants).toEqual(before.variants);
    expect(storage.objects.size).toBe(6);
  });

  it("keeps the current image when a retained object is missing, invalid or temporarily unreachable", async () => {
    const { first, second, storage, rollback } = await retainedPoster();
    const active = await storedVersion(second.mediaAssetVersionId);
    storage.inspectObject.mockResolvedValueOnce(null);
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "RETAINED_OBJECT_MISSING",
      retryable: false,
    });
    const target = await storedVersion(first.mediaAssetVersionId);
    const key = target.variants[0]!.objectKey;
    storage.inspectObject.mockResolvedValueOnce({
      ...storage.objects.get(key)!,
      contentHash: "unexpected",
    });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "RETAINED_OBJECT_INVALID",
      retryable: false,
    });
    storage.inspectObject.mockRejectedValueOnce(
      new CatalogueStorageError("verify", "REQUEST_TIMEOUT", true),
    );
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "STORAGE_VERIFICATION_FAILED",
      retryable: true,
    });
    expect(await storedVersion(active.id)).toEqual(active);
    expect(await storedVersion(target.id)).toEqual(target);
    await db.mediaVariant.delete({ where: { id: target.variants[0]!.id } });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "VERSION_INCOMPLETE",
    });
  });

  it("handles concurrent duplicate rollbacks and one winner for different targets", async () => {
    const { base, first, second, storage, rollback } = await retainedPoster();
    const results = await Promise.all([
      rollbackCatalogueMedia(db, rollback, storage),
      rollbackCatalogueMedia(db, rollback, storage),
    ]);
    expect(results.map(({ outcome }) => outcome).sort()).toEqual([
      "ALREADY_ACTIVE",
      "ROLLED_BACK",
    ]);
    const third = await prepareActivation(
      { ...base, operationId: randomUUID() },
      first.mediaAssetVersionId,
      storage,
    );
    expect(await activateCatalogueMedia(db, third)).toMatchObject({
      lifecycleRevision: 4,
    });
    const competing = [first, second].map((target) =>
      rollbackCatalogueMedia(
        db,
        {
          ...target,
          expectedCurrentVersionId: third.mediaAssetVersionId,
          expectedLifecycleRevision: 4,
        },
        storage,
      ),
    );
    const outcomes = await Promise.all(competing);
    expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual([
      "CONFLICT",
      "ROLLED_BACK",
    ]);
    expect(outcomes.find((outcome) => !outcome.ok)).toMatchObject({
      code: "CURRENT_VERSION_CHANGED",
    });
    expect(
      (await storedVersion(third.mediaAssetVersionId)).asset.lifecycleRevision,
    ).toBe(5);
  });

  it("rechecks expiry and verified metadata after HEAD outside the transaction", async () => {
    const { first, second, storage, rollback } = await retainedPoster();
    const before = await storedVersion(first.mediaAssetVersionId);
    const verify = storage.inspectObject.getMockImplementation()!;
    storage.inspectObject.mockImplementationOnce(async (key) => {
      await db.mediaAssetVersion.update({
        where: { id: before.id },
        data: { deleteAfter: new Date(0) },
      });
      return verify(key);
    });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "RETENTION_EXPIRED",
    });
    await db.mediaAssetVersion.update({
      where: { id: before.id },
      data: { deleteAfter: before.deleteAfter },
    });
    storage.inspectObject.mockImplementationOnce(async (key) => {
      await db.mediaVariant.update({
        where: { id: before.variants[0]!.id },
        data: { width: 80 },
      });
      return verify(key);
    });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "ROLLBACK_TARGET_CHANGED",
    });
    expect(
      (await storedVersion(second.mediaAssetVersionId)).asset.currentVersionId,
    ).toBe(second.mediaAssetVersionId);
  });

  it("lets a replacement win during rollback verification and rolls back all writes on retirement failure", async () => {
    const { base, first, second, storage, rollback } = await retainedPoster();
    const third = await prepareActivation(
      { ...base, operationId: randomUUID() },
      second.mediaAssetVersionId,
      storage,
    );
    const verify = storage.inspectObject.getMockImplementation()!;
    storage.inspectObject.mockImplementationOnce(async (key) => {
      expect(await activateCatalogueMedia(db, third)).toMatchObject({
        outcome: "REPLACED",
      });
      return verify(key);
    });
    expect(await rollbackCatalogueMedia(db, rollback, storage)).toMatchObject({
      code: "CURRENT_VERSION_CHANGED",
    });
    await db.mediaAssetVersion.update({
      where: { id: third.mediaAssetVersionId },
      data: { replacedAt: new Date(1) },
    });
    const old = await storedVersion(first.mediaAssetVersionId);
    const current = await storedVersion(third.mediaAssetVersionId);
    expect(
      await rollbackCatalogueMedia(
        db,
        {
          ...rollback,
          expectedCurrentVersionId: current.id,
          expectedLifecycleRevision: 3,
        },
        storage,
      ),
    ).toMatchObject({ code: "CURRENT_VERSION_INCONSISTENT" });
    expect(await storedVersion(old.id)).toEqual(old);
    expect(await storedVersion(current.id)).toEqual(current);
  });

  it("activates and replaces a title poster, retaining both versions and their objects", async () => {
    const first = await activationPoster();
    const storage = fakeStorage();
    const initial = await prepareActivation(first, null, storage);
    const before = await storedVersion(first.operationId);
    const publication = await db.title.findUniqueOrThrow({
      where: { id: first.ownerId },
      select: { publicationStatus: true },
    });
    expect(before).toMatchObject({
      status: "READY",
      activatedAt: null,
      asset: { currentVersionId: null },
    });
    const activated = await activateCatalogueMedia(db, initial);
    if (!activated.ok) throw new Error(activated.code);
    expect(activated).toMatchObject({
      outcome: "ACTIVATED",
      previousVersionId: null,
      currentVersionId: first.operationId,
    });

    const different = await sharp({
      create: { width: 145, height: 200, channels: 3, background: "#ea2" },
    })
      .png()
      .toBuffer();
    const uploadStarted = barrier();
    const resumeUpload = barrier();
    const upload = storage.uploadObject.getMockImplementation()!;
    storage.uploadObject.mockImplementationOnce(async (...args) => {
      uploadStarted.resolve();
      await resumeUpload.promise;
      return upload(...args);
    });
    download.mockResolvedValueOnce({
      ok: true,
      bytes: different,
      download: { attempts: 1, durationMs: 0, byteSize: different.length },
    });
    const second = {
      ...first,
      operationId: randomUUID(),
      sourceUrl: `${sourceUrl}?replacement=1`,
    };
    const preparing = prepareActivation(second, first.operationId, storage);
    try {
      await Promise.race([
        uploadStarted.promise,
        preparing.then(() => {
          throw new Error("Expected storage to pause");
        }),
      ]);
      expect(await storedVersion(second.operationId)).toMatchObject({
        status: "PROCESSING",
        asset: { currentVersionId: first.operationId },
      });
    } finally {
      resumeUpload.resolve();
    }
    const replacement = await preparing;
    expect(
      (await storedVersion(second.operationId)).asset.currentVersionId,
    ).toBe(first.operationId);
    const switched = await activateCatalogueMedia(db, replacement);
    if (!switched.ok) throw new Error(switched.code);
    expect(switched).toMatchObject({
      outcome: "REPLACED",
      previousVersionId: first.operationId,
      currentVersionId: second.operationId,
    });

    const old = await storedVersion(first.operationId);
    const current = await storedVersion(second.operationId);
    expect(old).toMatchObject({
      status: "READY",
      activatedAt: activated.activatedAt,
      replacedAt: switched.activatedAt,
      deleteAfter: mediaRetentionDeadline(switched.activatedAt),
      variants: before.variants,
    });
    expect(current).toMatchObject({
      status: "READY",
      activatedAt: switched.activatedAt,
      replacedAt: null,
      asset: { currentVersionId: current.id },
    });
    expect(current.variants[0]?.contentHash).not.toBe(
      old.variants[0]?.contentHash,
    );
    expect(
      new Set(
        [...old.variants, ...current.variants].map(
          ({ objectKey }) => objectKey,
        ),
      ),
    ).toEqual(new Set(storage.objects.keys()));
    expect(await activateCatalogueMedia(db, replacement)).toMatchObject({
      ok: true,
      outcome: "ALREADY_ACTIVE",
      activatedAt: switched.activatedAt,
    });
    expect(await activateCatalogueMedia(db, initial)).toMatchObject({
      ok: false,
      code: "VERSION_RETIRED",
      outcome: "CONFLICT",
    });
    expect(
      await activateCatalogueMedia(db, {
        ...replacement,
        mediaAssetVersionId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, code: "VERSION_NOT_FOUND" });
    expect(await storedVersion(current.id)).toEqual(current);
    expect(await storedVersion(old.id)).toEqual(old);
    expect(storage.uploadObject).toHaveBeenCalledTimes(4);
    expect(
      await db.title.findUniqueOrThrow({
        where: { id: first.ownerId },
        select: { publicationStatus: true },
      }),
    ).toEqual(publication);
  });

  it("rejects failed, foreign, missing, invalid, expired and incomplete versions", async () => {
    const input = await activationPoster();
    const original = await prepareActivation(input, null);
    await activateCatalogueMedia(db, original);
    const storage = fakeStorage();
    storage.uploadObject
      .mockImplementationOnce(storage.uploadObject.getMockImplementation()!)
      .mockRejectedValueOnce(
        new CatalogueStorageError("verify", "VERIFY_FAILED"),
      );
    const failed = { ...input, operationId: randomUUID() };
    expect(await prepareCatalogueMedia(db, failed, storage)).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
    });
    const active = await storedVersion(input.operationId);
    const candidate = await prepareActivation(
      { ...input, operationId: randomUUID() },
      active.id,
    );
    const foreign = await prepareActivation(await activationPoster(), null);
    const pending = await db.mediaAssetVersion.create({
      data: {
        mediaAssetId: original.mediaAssetId,
        processingProfile: "poster",
        processingVersion: "v1",
      },
    });
    for (const [id, code] of [
      [failed.operationId, "VERSION_NOT_READY"],
      [pending.id, "VERSION_NOT_READY"],
      [foreign.mediaAssetVersionId, "VERSION_NOT_FOUND"],
    ] as const) {
      expect(
        await activateCatalogueMedia(db, {
          ...candidate,
          mediaAssetVersionId: id,
        }),
      ).toMatchObject({ ok: false, code, retryable: false });
    }
    expect(
      await activateCatalogueMedia(db, {
        ...candidate,
        ownerId: foreign.ownerId,
      }),
    ).toMatchObject({ ok: false, code: "OWNER_MISMATCH" });
    expect(
      await activateCatalogueMedia(db, {
        ...candidate,
        mediaAssetId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, code: "ASSET_NOT_FOUND" });
    await db.mediaAssetVersion.update({
      where: { id: candidate.mediaAssetVersionId },
      data: { deleteAfter: new Date(0) },
    });
    expect(await activateCatalogueMedia(db, candidate)).toMatchObject({
      ok: false,
      code: "VERSION_SCHEDULED_FOR_DELETION",
    });
    await db.mediaAssetVersion.update({
      where: { id: candidate.mediaAssetVersionId },
      data: { deleteAfter: null },
    });
    const {
      variants: [card, master],
    } = await storedVersion(candidate.mediaAssetVersionId);
    await db.mediaVariant.update({
      where: { id: card!.id },
      data: { contentHash: null },
    });
    expect(await activateCatalogueMedia(db, candidate)).toMatchObject({
      ok: false,
      code: "VERSION_INCOMPLETE",
    });
    await db.mediaVariant.delete({ where: { id: master!.id } });
    await db.mediaVariant.update({
      where: { id: card!.id },
      data: { contentHash: card!.contentHash },
    });
    expect(await activateCatalogueMedia(db, candidate)).toMatchObject({
      ok: false,
      code: "VERSION_INCOMPLETE",
    });
    expect(await storedVersion(active.id)).toEqual(active);
  });

  it("rolls back the pointer and activation timestamp when the previous version cannot be retired", async () => {
    const input = await activationPoster();
    const initial = await prepareActivation(input, null);
    await activateCatalogueMedia(db, initial);
    const candidate = await prepareActivation(
      { ...input, operationId: randomUUID() },
      input.operationId,
    );
    // Simulate inconsistent historical data so the final write in the transaction fails.
    await db.mediaAssetVersion.update({
      where: { id: input.operationId },
      data: { replacedAt: new Date(1) },
    });
    const before = await storedVersion(input.operationId);
    const targetBefore = await storedVersion(candidate.mediaAssetVersionId);
    expect(await activateCatalogueMedia(db, candidate)).toMatchObject({
      ok: false,
      code: "CURRENT_VERSION_INCONSISTENT",
    });
    expect(await storedVersion(input.operationId)).toEqual(before);
    expect(await storedVersion(candidate.mediaAssetVersionId)).toEqual(
      targetBefore,
    );
  });

  it("serializes concurrent duplicates and permits only one distinct replacement for an expected pointer", async () => {
    const input = await activationPoster();
    const initial = await prepareActivation(input, null);
    const duplicates = await Promise.all([
      activateCatalogueMedia(db, initial),
      activateCatalogueMedia(db, initial),
    ]);
    expect(duplicates.map(({ outcome }) => outcome).sort()).toEqual([
      "ACTIVATED",
      "ALREADY_ACTIVE",
    ]);
    const first = await prepareActivation(
      { ...input, operationId: randomUUID() },
      input.operationId,
    );
    const second = await prepareActivation(
      { ...input, operationId: randomUUID() },
      input.operationId,
    );
    const results = await Promise.all([
      activateCatalogueMedia(db, first),
      activateCatalogueMedia(db, second),
    ]);
    expect(results.map(({ outcome }) => outcome).sort()).toEqual([
      "CONFLICT",
      "REPLACED",
    ]);
    const winner = results.find((result) => result.ok);
    const rejected = results.find((result) => !result.ok);
    expect(rejected).toMatchObject({
      code: "CURRENT_VERSION_CHANGED",
      currentVersionId: winner?.currentVersionId,
    });
    expect((await storedVersion(input.operationId)).replacedAt).toEqual(
      winner?.activatedAt,
    );
    expect(
      (await storedVersion(rejected!.mediaAssetVersionId)).activatedAt,
    ).toBeNull();
  });

  it("rejects an older operation that finishes after newer artwork was activated", async () => {
    const input = await activationPoster();
    await activateCatalogueMedia(db, await prepareActivation(input, null));
    const old = { ...input, operationId: randomUUID() };
    const entered = barrier();
    const resume = barrier();
    const preparing = prepareActivation(
      old,
      input.operationId,
      fakeStorage(async () => {
        entered.resolve();
        await resume.promise;
      }),
    );
    const fresh = { ...input, operationId: randomUUID() };
    try {
      await Promise.race([
        entered.promise,
        preparing.then(() => {
          throw new Error("Expected older operation at storage");
        }),
      ]);
      const newer = await prepareActivation(fresh, input.operationId);
      expect(await activateCatalogueMedia(db, newer)).toMatchObject({
        ok: true,
        outcome: "REPLACED",
      });
    } finally {
      resume.resolve();
    }
    const stale = await preparing;
    expect(await activateCatalogueMedia(db, stale)).toMatchObject({
      ok: false,
      outcome: "CONFLICT",
      code: "CURRENT_VERSION_CHANGED",
      currentVersionId: fresh.operationId,
      retryable: false,
    });
    expect(await storedVersion(old.operationId)).toMatchObject({
      status: "READY",
      activatedAt: null,
      asset: { currentVersionId: fresh.operationId },
    });
  });

  it("rejects invalid owners, unsafe sources, incompatible profiles and changed operation inputs", async () => {
    const input = poster();
    const storage = fakeStorage();
    await expect(
      prepareCatalogueMedia(db, { ...input, ownerId: randomUUID() }, storage),
    ).resolves.toMatchObject({ failure: { code: "OWNER_NOT_FOUND" } });
    await expect(
      prepareCatalogueMedia(
        db,
        { ...input, sourceUrl: "https://localhost/a" },
        storage,
      ),
    ).resolves.toMatchObject({ failure: { code: "INVALID_SOURCE_URL" } });
    await expect(
      prepareCatalogueMedia(
        db,
        { ...input, ownerType: "PERSON" } as unknown as CatalogueMediaRequest,
        storage,
      ),
    ).resolves.toMatchObject({ failure: { code: "INVALID_REQUEST" } });
    expect(storage.uploadObject).not.toHaveBeenCalled();
    await prepareCatalogueMedia(db, input, storage);
    await expect(
      prepareCatalogueMedia(
        db,
        { ...input, sourceUrl: `${sourceUrl}?v=2` },
        storage,
      ),
    ).resolves.toMatchObject({ failure: { code: "OPERATION_CONFLICT" } });
    await expect(
      prepareCatalogueMedia(
        db,
        {
          ...input,
          ownerType: "SEASON",
          ownerId: seasonId,
        },
        storage,
      ),
    ).resolves.toMatchObject({ failure: { code: "OPERATION_CONFLICT" } });
    expect(storage.uploadObject).toHaveBeenCalledTimes(2);
  });

  it("reserves one slot for distinct concurrent operations and permits identical hashes", async () => {
    const storage = fakeStorage();
    const [first, second] = [poster(), poster()].map((request) => ({
      ...request,
      ownerId: concurrentTitleId,
    }));
    const [a, b] = await Promise.all([
      prepareCatalogueMedia(db, first!, storage),
      prepareCatalogueMedia(db, second!, storage),
    ]);
    if (!a?.ok || !b?.ok) throw new Error("Both versions should be READY");
    expect(a.mediaAssetId).toBe(b.mediaAssetId);
    expect(a.mediaAssetVersionId).not.toBe(b.mediaAssetVersionId);
    expect(a.variants.map(({ contentHash }) => contentHash)).toEqual(
      b.variants.map(({ contentHash }) => contentHash),
    );
    expect(
      new Set([...a.variants, ...b.variants].map(({ objectKey }) => objectKey))
        .size,
    ).toBe(4);
    expect(
      await db.mediaAsset.count({
        where: { titleId: concurrentTitleId, purpose: "POSTER" },
      }),
    ).toBe(1);
    await expect(
      db.mediaAsset.create({
        data: {
          titleId: concurrentTitleId,
          purpose: "POSTER",
          sourceType: "POSTER",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("prevents double execution and fences an abandoned execution after reclamation", async () => {
    const input = poster();
    const entered = barrier();
    const resume = barrier();
    let blocked = false;
    const storage = fakeStorage(async () => {
      if (blocked) return;
      blocked = true;
      entered.resolve();
      await resume.promise;
    });
    // If the first call fails before uploading, do not hang waiting for the barrier.
    const first = prepareCatalogueMedia(db, input, storage);
    try {
      await Promise.race([
        entered.promise,
        first.then(() => {
          throw new Error("Expected first execution to reach storage");
        }),
      ]);
      const duplicate = await prepareCatalogueMedia(db, input, storage);
      expect(duplicate).toMatchObject({
        ok: false,
        failure: { code: "PROCESSING_IN_PROGRESS", retryable: true },
      });
      expect(storage.uploadObject).toHaveBeenCalledTimes(1);
      await db.mediaAssetVersion.update({
        where: { id: input.operationId },
        data: { claimExpiresAt: new Date(0) },
      });
      const recovered = await prepareCatalogueMedia(db, input, storage);
      expect(recovered).toMatchObject({ ok: true, versionStatus: "READY" });
    } finally {
      resume.resolve();
    }
    expect(await first).toMatchObject({
      ok: false,
      failure: { code: "CLAIM_LOST" },
    });
    expect((await storedVersion(input.operationId)).variants).toHaveLength(2);
    expect(storage.objects.size).toBe(2);
  });

  it("retries failed downloads and permanently stops on invalid image bytes", async () => {
    const storage = fakeStorage();
    download.mockResolvedValueOnce({
      ok: false,
      failure: { stage: "download", code: "DOWNLOAD_TIMEOUT", retryable: true },
      download: { durationMs: 0, attempts: 2 },
    });
    const input = poster();
    expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
      failure: { code: "DOWNLOAD_TIMEOUT", retryable: true },
      variants: [],
    });
    expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
      ok: true,
      mediaAssetVersionId: input.operationId,
    });
    const corrupt = poster();
    download.mockResolvedValueOnce({
      ok: true,
      bytes: Buffer.from("not an image"),
      download: { durationMs: 0, attempts: 1, byteSize: 12 },
    });
    expect(await prepareCatalogueMedia(db, corrupt, storage)).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
      failure: { stage: "inspect", retryable: false },
    });
    expect(await prepareCatalogueMedia(db, corrupt, storage)).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
      failure: { stage: "inspect", retryable: false },
    });
    expect(storage.uploadObject).toHaveBeenCalledTimes(2);
  });

  it("preserves active artwork and persists only the verified partial variant until retry", async () => {
    const initial = poster();
    const active = await prepareCatalogueMedia(db, initial, fakeStorage());
    if (!active.ok) throw new Error(active.failure.code);
    await db.mediaAsset.update({
      where: { id: active.mediaAssetId },
      data: { currentVersionId: active.mediaAssetVersionId },
    });
    const replacement = poster();
    const storage = fakeStorage();
    storage.uploadObject
      .mockImplementationOnce(storage.uploadObject.getMockImplementation()!)
      .mockRejectedValueOnce(
        new CatalogueStorageError("verify", "VERIFY_FAILED", true),
      );
    const partial = await prepareCatalogueMedia(db, replacement, storage);
    expect(partial).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
      failure: { code: "PARTIAL_UPLOAD", retryable: true },
      execution: {
        failedVariants: [{ variant: "MASTER", code: "VERIFY_FAILED" }],
      },
    });
    const before = await storedVersion(replacement.operationId);
    expect(before.variants.map(({ type }) => type)).toEqual(["CARD"]);
    const recovered = await prepareCatalogueMedia(db, replacement, storage);
    expect(recovered).toMatchObject({
      ok: true,
      versionStatus: "READY",
      execution: {
        storedVariants: [{ disposition: "reused" }, { disposition: "created" }],
      },
    });
    const after = await storedVersion(replacement.operationId);
    expect(after.variants[0]?.id).toBe(before.variants[0]?.id);
    expect(after.asset.currentVersionId).toBe(active.mediaAssetVersionId);
  });

  it("rolls back variant writes after a DB error and retries using the existing storage objects", async () => {
    const input = poster();
    const other = await prepareCatalogueMedia(db, poster(), fakeStorage());
    if (!other.ok) throw new Error(other.failure.code);
    const occupiedKey = catalogueObjectKey(
      {
        ownerType: "TITLE",
        ownerId: titleId,
        mediaAssetId: other.mediaAssetId,
        mediaAssetVersionId: input.operationId,
      },
      "MASTER",
      "webp",
    );
    const otherMaster = other.variants.find(({ type }) => type === "MASTER")!;
    // Put the second object's key on another test variant to force a real DB
    // uniqueness failure after the new version's CARD insert has run.
    await db.mediaVariant.update({
      where: { id: otherMaster.id },
      data: { objectKey: occupiedKey },
    });
    const storage = fakeStorage();
    try {
      expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
        ok: false,
        versionStatus: "FAILED",
        failure: { code: "PERSISTENCE_FAILED", retryable: true },
      });
      expect(storage.objects.size).toBe(2);
      expect((await storedVersion(input.operationId)).variants).toEqual([]);
    } finally {
      await db.mediaVariant.update({
        where: { id: otherMaster.id },
        data: { objectKey: otherMaster.objectKey },
      });
    }
    expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
      ok: true,
      versionStatus: "READY",
      execution: {
        storedVariants: [{ disposition: "reused" }, { disposition: "reused" }],
      },
    });
    expect(storage.objects.size).toBe(2);
  });

  it("rejects immutable metadata conflicts without overwriting existing variant rows", async () => {
    const input = poster();
    const storage = fakeStorage();
    storage.uploadObject
      .mockImplementationOnce(storage.uploadObject.getMockImplementation()!)
      .mockRejectedValueOnce(
        new CatalogueStorageError("upload", "UPLOAD_FAILED", true),
      );
    await prepareCatalogueMedia(db, input, storage);
    const [card] = (await storedVersion(input.operationId)).variants;
    await db.mediaVariant.update({
      where: { id: card!.id },
      data: { width: 80 },
    });
    expect(await prepareCatalogueMedia(db, input, storage)).toMatchObject({
      ok: false,
      versionStatus: "FAILED",
      failure: { code: "VARIANT_CONFLICT", retryable: false },
    });
    expect((await storedVersion(input.operationId)).variants).toMatchObject([
      { id: card!.id, width: 80 },
    ]);
  });
});

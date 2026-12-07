import { randomUUID } from "node:crypto";

import {
  catalogueObjectKey,
  CatalogueStorageError,
  type CatalogueR2Storage,
  type CatalogueUploadReceipt,
} from "@townhawll/storage/catalogue-r2";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { downloadSourceImage } from "../src/download-source.js";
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
  const objects = new Map<string, string>();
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
      if (existing !== input.contentHash)
        throw new CatalogueStorageError("verify", "CONTENT_CONFLICT");
      return {
        ...receipt,
        disposition: "reused",
        verification: "DOWNLOADED_SHA256",
      };
    }
    objects.set(input.key, input.contentHash);
    return {
      ...receipt,
      disposition: "created",
      verification: "HEAD_METADATA",
    } satisfies CatalogueUploadReceipt;
  });
  return { uploadObject, objects };
}

let db: typeof import("@townhawll/db").db;
let titleId: string;
let concurrentTitleId: string;
let seasonId: string;
let personId: string;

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
    await db.$disconnect();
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
    }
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

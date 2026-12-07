import { createHash, randomUUID } from "node:crypto";

import {
  catalogueObjectKey,
  createCatalogueR2Storage,
  type CatalogueR2Storage,
} from "@townhawll/storage/catalogue-r2";
import sharp from "sharp";
import { expect, it } from "vitest";

import {
  activateCatalogueMedia,
  listRetainedMediaVersions,
  rollbackCatalogueMedia,
} from "../src/activate-catalogue-media.js";
import { cleanupCatalogueMedia } from "../src/cleanup-catalogue-media.js";
import {
  prepareCatalogueMedia,
  type CatalogueMediaRequest,
} from "../src/prepare-catalogue-media.js";
import { processingProfiles } from "../src/profiles.js";

it.skipIf(process.env.TOWNHAWLL_R2_SHARED_DEV_SMOKE !== "1")(
  "round trips isolated catalogue artwork through the shared development bucket",
  async () => {
    if (
      process.env.NODE_ENV === "production" ||
      process.env.R2_BUCKET_NAME?.trim() !== "townhawll-media-dev"
    )
      throw new Error(
        "Use the shared development bucket in a non-production environment.",
      );
    const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
    if (
      !["postgresql:", "postgres:"].includes(databaseUrl.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname) ||
      !databaseUrl.pathname.endsWith("_test")
    )
      throw new Error(
        "The shared R2 smoke test requires a local *_test database.",
      );

    const storage = createCatalogueR2Storage();
    const { db } = await import("@townhawll/db");
    const ownerId = randomUUID();
    const seriesId = randomUUID();
    const gameId = randomUUID();
    const seasonId = randomUUID();
    const personId = randomUUID();
    const mediaAssetId = randomUUID();
    const owner = { ownerType: "TITLE", ownerId, mediaAssetId } as const;
    const versions = [randomUUID(), randomUUID()] as const;
    const keysFor = (mediaAssetVersionId: string) =>
      (["CARD", "MASTER"] as const).map((type) =>
        catalogueObjectKey({ ...owner, mediaAssetVersionId }, type, "webp"),
      );
    const planned = new Set(versions.flatMap(keysFor));
    const fixtureAssetIds = [mediaAssetId];
    type UploadInput = Parameters<CatalogueR2Storage["uploadObject"]>[0];
    const created = new Map<string, UploadInput>();
    let uploadCount = 0;
    const scoped: Pick<
      CatalogueR2Storage,
      "uploadObject" | "inspectObject" | "deleteObject"
    > = {
      async uploadObject(input, signal) {
        expect(planned.has(input.key)).toBe(true);
        if (keysFor(versions[1]).includes(input.key)) {
          expect((await readSlot()).currentVersionId).toBe(versions[0]);
        }
        uploadCount++;
        const receipt = await storage.uploadObject(input, signal);
        if (receipt.disposition === "created") created.set(input.key, input);
        return receipt;
      },
      inspectObject: storage.inspectObject,
      async deleteObject(key, signal) {
        expect(created.has(key)).toBe(true);
        await storage.deleteObject(key, signal);
      },
    };
    const first = {
      ...owner,
      mediaAssetVersionId: versions[0],
      expectedCurrentVersionId: null,
      expectedLifecycleRevision: 0,
    };
    const readSlot = () =>
      db.mediaAsset.findUniqueOrThrow({ where: { id: mediaAssetId } });
    const prepare = (operationId: string, image: string) =>
      prepareCatalogueMedia(
        db,
        {
          ...owner,
          operationId,
          purpose: "POSTER",
          profile: "poster",
          profileVersion: "v1",
          sourceUrl: `https://image.tmdb.org/t/p/w342/${image}.jpg`,
        },
        scoped,
      );

    try {
      for (const key of planned)
        expect(await storage.inspectObject(key)).toBeNull();
      await db.title.create({
        data: {
          id: ownerId,
          slug: ownerId,
          title: "R2 lifecycle fixture",
          type: "MOVIE",
          movie: { create: {} },
        },
      });
      await db.mediaAsset.create({
        data: {
          id: mediaAssetId,
          titleId: ownerId,
          purpose: "POSTER",
          sourceType: "POSTER",
          provider: "TMDB",
        },
      });
      const initial = await prepare(versions[0], "8cdWjvZQUExUUTzyp4t6EDMubfO");
      if (!initial.ok)
        throw new Error(`Initial preparation failed: ${initial.failure.code}`);
      expect(initial.variants.map(({ type }) => type)).toEqual([
        "CARD",
        "MASTER",
      ]);
      expect(initial.sourceByteSize).toBeGreaterThan(0);
      expect((await readSlot()).currentVersionId).toBeNull();
      for (const variant of initial.variants) {
        const { objectKey, byteSize, contentHash, mimeType, width, height } =
          variant;
        expect(await storage.inspectObject(objectKey)).toMatchObject({
          byteSize,
          contentHash,
          mimeType,
        });
        const bytes = await storage.readObject(objectKey, byteSize);
        expect(bytes.byteLength).toBe(byteSize);
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(
          contentHash,
        );
        expect(await sharp(bytes).metadata()).toMatchObject({
          width,
          height,
          format: "webp",
        });
        const publicUrl = storage.getPublicUrl(objectKey);
        const response = await fetch(publicUrl, {
          method: "HEAD",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("image/webp");
        const original = created.get(objectKey);
        if (!original)
          throw new Error("The isolated fixture was not confirmed as created.");
        expect(await scoped.uploadObject(original)).toMatchObject({
          objectKey,
          disposition: "reused",
          verification: "DOWNLOADED_SHA256",
        });
      }
      const activated = await activateCatalogueMedia(db, first);
      if (!activated.ok) throw new Error(activated.code);
      expect(activated).toMatchObject({
        outcome: "ACTIVATED",
        currentVersionId: versions[0],
      });
      const replacement = await prepare(
        versions[1],
        "8VGASxEyFErWwEXDbyEKX9lKntZ",
      );
      if (!replacement.ok)
        throw new Error(
          `Replacement preparation failed: ${replacement.failure.code}`,
        );
      expect(created.size).toBe(4);
      expect((await readSlot()).currentVersionId).toBe(versions[0]);
      expect(replacement.variants[0]?.contentHash).not.toBe(
        initial.variants[0]?.contentHash,
      );
      const second = {
        ...first,
        mediaAssetVersionId: versions[1],
        expectedCurrentVersionId: versions[0],
        expectedLifecycleRevision: activated.lifecycleRevision,
      };
      const replaced = await activateCatalogueMedia(db, second);
      if (!replaced.ok) throw new Error(replaced.code);
      expect(replaced).toMatchObject({ currentVersionId: versions[1] });
      expect(await listRetainedMediaVersions(db, owner)).toMatchObject({
        versions: [{ id: versions[0], state: "RETAINED", canRollback: true }],
      });
      for (const key of keysFor(versions[0]))
        expect(await storage.inspectObject(key)).not.toBeNull();
      const uploadsBeforeRollback = uploadCount;
      expect(
        await rollbackCatalogueMedia(
          db,
          {
            ...first,
            expectedCurrentVersionId: versions[1],
            expectedLifecycleRevision: replaced.lifecycleRevision,
          },
          scoped,
        ),
      ).toMatchObject({
        ok: true,
        outcome: "ROLLED_BACK",
        currentVersionId: versions[0],
      });
      expect(uploadCount).toBe(uploadsBeforeRollback);
      expect(await listRetainedMediaVersions(db, owner)).toMatchObject({
        versions: [{ id: versions[1], state: "RETAINED", canRollback: true }],
      });
      expect(
        await cleanupCatalogueMedia(db, first, { storage: scoped }),
      ).toMatchObject({ code: "ACTIVE_VERSION" });
      expect(
        await cleanupCatalogueMedia(db, second, { storage: scoped }),
      ).toMatchObject({ code: "WITHIN_RETENTION" });
      await db.mediaAssetVersion.update({
        where: { id: versions[1] },
        data: { deleteAfter: new Date(0) },
      });
      expect(
        await cleanupCatalogueMedia(db, second, { storage: scoped }),
      ).toMatchObject({ ok: true, outcome: "CLEANED" });
      expect(
        await db.mediaAssetVersion.findUniqueOrThrow({
          where: { id: versions[1] },
          include: { variants: true },
        }),
      ).toMatchObject({
        status: "DELETED",
        deletedAt: expect.any(Date) as Date,
        variants: [],
      });
      for (const key of keysFor(versions[1]))
        expect(await storage.inspectObject(key)).toBeNull();
      for (const key of keysFor(versions[0]))
        expect(await storage.inspectObject(key)).not.toBeNull();
      expect((await readSlot()).currentVersionId).toBe(versions[0]);
      expect(
        await cleanupCatalogueMedia(db, second, { storage: scoped }),
      ).toMatchObject({ ok: true, outcome: "ALREADY_CLEANED" });

      await db.title.create({
        data: {
          id: seriesId,
          slug: seriesId,
          title: "R2 series fixture",
          type: "SERIES",
          series: { create: {} },
        },
      });
      await db.title.create({
        data: {
          id: gameId,
          slug: gameId,
          title: "R2 game fixture",
          type: "GAME",
          game: { create: {} },
        },
      });
      await db.season.create({
        data: { id: seasonId, seriesTitleId: seriesId, seasonNumber: 1 },
      });
      await db.person.create({
        data: { id: personId, name: "R2 portrait fixture" },
      });
      const samples = [
        {
          ownerType: "TITLE",
          ownerId: seriesId,
          purpose: "HERO_ART",
          profile: "hero",
          sourceType: "BACKDROP",
          provider: "TMDB",
          sourceUrl:
            "https://image.tmdb.org/t/p/w780/8sNiAPPYU14PUepFNeSNGUTiHW.jpg",
        },
        {
          ownerType: "SEASON",
          ownerId: seasonId,
          purpose: "POSTER",
          profile: "poster",
          sourceType: "POSTER",
          provider: "TMDB",
          sourceUrl:
            "https://image.tmdb.org/t/p/w342/8cdWjvZQUExUUTzyp4t6EDMubfO.jpg",
        },
        {
          ownerType: "PERSON",
          ownerId: personId,
          purpose: "PERSON_IMAGE",
          profile: "portrait",
          sourceType: "PROFILE",
          provider: "TMDB",
          sourceUrl:
            "https://image.tmdb.org/t/p/w185/4Xujtewxqt6aU0Y81tsS9gkjizk.jpg",
        },
        {
          ownerType: "TITLE",
          ownerId: gameId,
          purpose: "POSTER",
          profile: "poster",
          sourceType: "COVER",
          provider: "IGDB",
          sourceUrl:
            "https://images.igdb.com/igdb/image/upload/t_cover_big/co1r7f.jpg",
        },
      ] as const satisfies readonly (Omit<
        CatalogueMediaRequest,
        "operationId" | "profileVersion"
      > & {
        sourceType: "BACKDROP" | "POSTER" | "PROFILE" | "COVER";
        provider: "TMDB" | "IGDB";
      })[];
      for (const { sourceType, provider, ...sample } of samples) {
        const assetId = randomUUID();
        const operationId = randomUUID();
        const profile = processingProfiles[sample.profile];
        const identity = {
          ownerType: sample.ownerType,
          ownerId: sample.ownerId,
          mediaAssetId: assetId,
          mediaAssetVersionId: operationId,
        };
        for (const { type, format } of profile.variants) {
          const key = catalogueObjectKey(identity, type, format);
          expect(await storage.inspectObject(key)).toBeNull();
          planned.add(key);
        }
        fixtureAssetIds.push(assetId);
        await db.mediaAsset.create({
          data: {
            id: assetId,
            purpose: sample.purpose,
            sourceType,
            provider,
            ...(sample.ownerType === "TITLE" && { titleId: sample.ownerId }),
            ...(sample.ownerType === "SEASON" && { seasonId: sample.ownerId }),
            ...(sample.ownerType === "PERSON" && { personId: sample.ownerId }),
          },
        });
        const prepared = await prepareCatalogueMedia(
          db,
          {
            ...sample,
            operationId,
            profileVersion: profile.version,
          },
          scoped,
        );
        if (!prepared.ok)
          throw new Error(
            `${sample.ownerType}/${sample.profile} preparation failed: ${prepared.failure.code}`,
          );
        const row = await db.mediaAssetVersion.findUniqueOrThrow({
          where: { id: operationId },
          include: { variants: true },
        });
        expect(row.status).toBe("READY");
        expect(row.variants).toHaveLength(profile.variants.length);
        for (const variant of row.variants) {
          const response = await fetch(
            storage.getPublicUrl(variant.objectKey),
            {
              redirect: "error",
              signal: AbortSignal.timeout(10_000),
            },
          );
          expect(response.status).toBe(200);
          expect(response.headers.get("content-type")).toBe("image/webp");
          const bytes = Buffer.from(await response.arrayBuffer());
          expect(BigInt(bytes.byteLength)).toBe(variant.byteSize);
          expect(createHash("sha256").update(bytes).digest("hex")).toBe(
            variant.contentHash,
          );
        }
        expect(
          await activateCatalogueMedia(db, {
            ...identity,
            expectedCurrentVersionId: null,
            expectedLifecycleRevision: 0,
          }),
        ).toMatchObject({ ok: true, currentVersionId: operationId });
      }
      console.info(
        "Shared R2 fixture sizes",
        JSON.stringify({
          sourceBytes: initial.sourceByteSize,
          variants: initial.variants.map(
            ({ type, byteSize, width, height }) => ({
              type,
              byteSize,
              width,
              height,
            }),
          ),
        }),
      );
    } finally {
      try {
        const remaining = await Promise.allSettled(
          [...planned].map(async (key) => {
            if (created.has(key) && (await storage.inspectObject(key)))
              await scoped.deleteObject(key);
            if (await storage.inspectObject(key))
              throw new Error("Object remains");
          }),
        );
        const leftovers = [...planned].filter(
          (_, index) => remaining[index]?.status === "rejected",
        );
        expect(
          leftovers,
          "Fixture keys present or unverified after cleanup",
        ).toEqual([]);
      } finally {
        try {
          await db.$transaction([
            db.mediaAsset.updateMany({
              where: { id: { in: fixtureAssetIds } },
              data: { currentVersionId: null },
            }),
            db.mediaAssetVersion.deleteMany({
              where: { mediaAssetId: { in: fixtureAssetIds } },
            }),
            db.mediaAsset.deleteMany({
              where: { id: { in: fixtureAssetIds } },
            }),
            db.season.deleteMany({
              where: { id: seasonId, seriesTitleId: seriesId },
            }),
            db.person.deleteMany({ where: { id: personId } }),
            db.title.deleteMany({
              where: { id: { in: [ownerId, seriesId, gameId] } },
            }),
          ]);
        } finally {
          await db.$disconnect();
        }
      }
    }
  },
  120_000,
);

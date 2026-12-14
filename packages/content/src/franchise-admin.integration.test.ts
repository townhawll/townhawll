import {
  cleanCoversFixture,
  processCoverFixture,
} from "./cover-processing.fixture.ts";
import { randomUUID } from "node:crypto";
import { PermissionRequiredError } from "@townhawll/auth/permissions";
import type {
  PrivateObjectStorage,
  ReadObjectResult,
} from "@townhawll/storage";
import sharp from "sharp";
import {
  CoverTargetUnavailableError,
  readFranchiseCover,
  updateFranchiseCover,
} from "./franchise-covers.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFranchiseAdmin } from "./franchise-admin.ts";
import { staffFixture } from "./fixtures.ts";
import {
  browsePublicCatalogue,
  findPublicFranchise,
  listPublicFranchises,
} from "./public-discovery.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
let db: typeof import("@townhawll/db").db;

describe.skipIf(!enabled)("franchise admin PostgreSQL", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    await db.$connect();
  });
  afterAll(async () => db?.$disconnect());

  it("manages canonical membership and order, detects stale writes, and archives safely", async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: { email: `franchise-${marker}@example.test` },
    });
    const admin = staffFixture(user.id, ["ADMIN"]);
    const denied = staffFixture(user.id, ["MODERATOR"]);
    const service = createFranchiseAdmin(db);
    const requestId = randomUUID();
    const details = {
      name: `Group ${marker}`,
      type: "FRANCHISE",
      description: "Original description",
    };
    await expect(
      service.create(denied, details, requestId),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    const { id } = await service.create(admin, details, requestId);
    const other = await service.create(
      admin,
      { name: `Other ${marker}`, type: "SERIES" },
      requestId,
    );
    await expect(
      service.create(
        admin,
        { ...details, name: details.name.toUpperCase() },
        requestId,
      ),
    ).rejects.toThrow("already exists");
    const title = async (
      name: string,
      publicationStatus: "DRAFT" | "PUBLISHED",
    ) =>
      db.title.create({
        data: {
          slug: `${name.toLowerCase()}-${marker}`,
          title: `${name} ${marker}`,
          type: "MOVIE",
          publicationStatus,
          reviewStatus: "APPROVED",
          primaryReleaseDate: new Date(
            name === "Beta" ? "2020-01-01" : "2019-01-01",
          ),
          movie: { create: {} },
        },
      });
    const alpha = await title("Alpha", "PUBLISHED");
    const beta = await title("Beta", "PUBLISHED");
    const draft = await title("Draft", "DRAFT");
    await db.titleFranchise.create({
      data: { franchiseId: other.id, titleId: alpha.id },
    });
    const read = async () => {
      const franchise = await service.get(admin, id);
      if (!franchise) throw new Error("Fixture franchise missing");
      return franchise;
    };
    const mutate = async (input: Record<string, unknown>) =>
      service.mutate(
        admin,
        id,
        { ...input, revision: (await read()).revision },
        requestId,
      );

    expect(await service.searchTitles(admin, id, marker)).toHaveLength(3);
    await mutate({
      action: "edit",
      ...details,
      type: "SHARED_UNIVERSE",
      description: "Edited description",
    });
    expect(await read()).toMatchObject({
      type: "SHARED_UNIVERSE",
      description: "Edited description",
    });
    await mutate({ action: "add", titleIds: [beta.id, draft.id, alpha.id] });
    await mutate({ action: "add", titleIds: [beta.id] });
    await expect(
      mutate({ action: "add", titleIds: [beta.id, beta.id] }),
    ).rejects.toThrow();
    expect((await read()).titles.map(({ id }) => id)).toEqual([
      beta.id,
      draft.id,
      alpha.id,
    ]);
    expect(await service.searchTitles(admin, id, marker)).toEqual([]);
    expect(
      (
        await db.title.findUniqueOrThrow({ where: { id: alpha.id } })
      ).updatedAt.getTime(),
    ).toBeGreaterThan(alpha.updatedAt.getTime());
    const publicBefore = await findPublicFranchise(db, id, { pageSize: 1 });
    expect(publicBefore?.titles).toMatchObject({
      total: 2,
      items: [{ id: beta.id }],
    });
    await expect(
      mutate({ action: "reorder", titleIds: [alpha.id, beta.id] }),
    ).rejects.toThrow("every current title");

    const { revision } = await read();
    const concurrent = await Promise.allSettled([
      service.mutate(
        admin,
        id,
        {
          action: "reorder",
          revision,
          titleIds: [alpha.id, beta.id, draft.id],
        },
        requestId,
      ),
      service.mutate(
        admin,
        id,
        { action: "remove", revision, titleId: draft.id, confirmed: true },
        requestId,
      ),
    ]);
    expect(
      concurrent.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const stale = concurrent.find((result) => result.status === "rejected");
    expect(stale?.reason).toBeInstanceOf(Error);
    if (stale?.reason instanceof Error)
      expect(stale.reason.message).toContain("changed");
    if ((await read()).titles.some((title) => title.id === draft.id))
      await mutate({ action: "remove", titleId: draft.id, confirmed: true });
    await mutate({ action: "reorder", titleIds: [alpha.id, beta.id] });
    expect(
      (await findPublicFranchise(db, id, { page: 2, pageSize: 1 }))?.titles
        .items,
    ).toMatchObject([{ id: beta.id }]);

    await expect(
      service.mutate(
        denied,
        id,
        {
          action: "archive",
          revision: (await read()).revision,
          confirmed: true,
        },
        requestId,
      ),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    await mutate({ action: "archive", confirmed: true });
    expect(await findPublicFranchise(db, id)).toBeNull();
    expect(await listPublicFranchises(db, { query: details.name })).toEqual([]);
    expect((await browsePublicCatalogue(db, { franchiseId: id })).total).toBe(
      0,
    );
    expect(
      (
        await service.list(admin, {
          archived: true,
          type: "SHARED_UNIVERSE",
          query: details.name,
        })
      ).items,
    ).toMatchObject([{ id, _count: { titles: 2 } }]);
    expect(
      await db.title.count({
        where: { id: { in: [alpha.id, beta.id, draft.id] } },
      }),
    ).toBe(3);
    expect(
      await db.titleFranchise.count({
        where: { franchiseId: other.id, titleId: alpha.id },
      }),
    ).toBe(1);
    await mutate({ action: "restore", confirmed: true });
    expect((await findPublicFranchise(db, id))?.titles.items).toMatchObject([
      { id: alpha.id },
      { id: beta.id },
    ]);
    await db.libraryEntry.create({
      data: { userId: user.id, titleId: alpha.id, status: "WATCHED" },
    });
    expect(
      (await findPublicFranchise(db, id, { sort: "release-desc", pageSize: 1 }))
        ?.titles.items,
    ).toMatchObject([{ id: beta.id }]);
    expect(
      (await findPublicFranchise(db, id, { sort: "release-asc", pageSize: 1 }))
        ?.titles.items,
    ).toMatchObject([{ id: alpha.id }]);
    expect(
      (await findPublicFranchise(db, id, { query: "Beta", kind: "MOVIE" }))
        ?.titles.items,
    ).toMatchObject([{ id: beta.id }]);
    expect(
      (await findPublicFranchise(db, id, { query: "Draft" }))?.titles.total,
    ).toBe(0);
    expect(
      (
        await findPublicFranchise(
          db,
          id,
          { hideCompleted: true, page: 2, pageSize: 1 },
          { user: { id: user.id, status: "ACTIVE" } },
        )
      )?.titles,
    ).toMatchObject({
      page: 1,
      total: 1,
      items: [{ id: beta.id }],
    });
    expect(
      (await findPublicFranchise(db, id, { hideCompleted: true }))?.titles
        .total,
    ).toBe(2);
    const events = await db.adminAuditEvent.findMany({
      where: { targetType: "franchise", targetId: id },
    });
    expect(events.map(({ action }) => action)).toEqual(
      expect.arrayContaining(
        [
          "created",
          "edit",
          "add",
          "remove",
          "reorder",
          "archive",
          "restore",
        ].map((action) => `catalogue.franchise.${action}`),
      ),
    );
    expect(
      events.every(
        ({ actorId, result }) => actorId === user.id && result === "SUCCESS",
      ),
    ).toBe(true);

    await db.franchiseProviderMapping.create({
      data: { franchiseId: id, provider: "TMDB", providerFranchiseId: marker },
    });
    await mutate({ action: "archive", confirmed: true });
    const deleteRequest = {
      action: "delete",
      revision: (await read()).revision,
      confirmed: true,
    };
    await expect(
      service.mutate(denied, id, deleteRequest, requestId),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    await expect(
      service.mutate(
        admin,
        id,
        { ...deleteRequest, confirmed: false },
        requestId,
      ),
    ).rejects.toThrow();
    expect(await read()).toMatchObject({ archived: true });
    await expect(
      service.mutate(admin, id, deleteRequest, requestId),
    ).resolves.toEqual({ deleted: true });
    expect(await service.get(admin, id)).toBeNull();
    expect(
      await db.franchiseProviderMapping.count({ where: { franchiseId: id } }),
    ).toBe(0);
    expect(await db.titleFranchise.count({ where: { franchiseId: id } })).toBe(
      0,
    );
    expect(
      await db.title.count({ where: { id: { in: [alpha.id, beta.id] } } }),
    ).toBe(2);
    expect(
      await db.titleFranchise.count({
        where: { franchiseId: other.id, titleId: alpha.id },
      }),
    ).toBe(1);
    expect(
      await db.adminAuditEvent.findFirst({
        where: {
          targetType: "franchise",
          targetId: id,
          action: "catalogue.franchise.delete",
        },
      }),
    ).toMatchObject({
      actorId: user.id,
      result: "SUCCESS",
      changes: { franchise: { titleCount: 2, providerMappingCount: 1 } },
    });
  });
  it("uses private, validated covers and cleans up only detached franchise artwork", async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: { email: `cover-${marker}@example.test` },
    });
    const staff = staffFixture(user.id, ["ADMIN"]);
    const denied = staffFixture(user.id, ["MODERATOR"]);
    const objects = new Map<string, ReadObjectResult>();
    const storage: PrivateObjectStorage = {
      async uploadObject({ key, body, contentType }) {
        objects.set(key, { body, contentType });
        return Promise.resolve();
      },
      async deleteObject(key) {
        objects.delete(key);
        return Promise.resolve();
      },
      readObject(key) {
        return Promise.resolve(objects.get(key) ?? null);
      },
    };
    const service = createFranchiseAdmin(db);
    const req = randomUUID();
    const { id } = await service.create(
      staff,
      { name: marker, type: "SERIES" },
      req,
    );
    const bytes = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const image = { bytes, claimedContentType: "image/png" };

    await expect(
      updateFranchiseCover(db, denied, id, image, req, storage),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
    await expect(
      updateFranchiseCover(
        db,
        staff,
        id,
        { bytes: new Uint8Array(10) },
        req,
        storage,
      ),
    ).rejects.toMatchObject({ name: "StorageValidationError" });
    expect(objects.size).toBe(0);
    const original = await updateFranchiseCover(
      db,
      staff,
      id,
      image,
      req,
      storage,
    );
    if (!("jobId" in original)) throw new Error("Expected queued cover");
    expect(await processCoverFixture(db, storage, original)).toMatchObject({
      outcome: "ACTIVATED",
    });
    const key = [...objects.keys()][0];
    if (!key) throw new Error("Missing stored cover");
    expect(key).toContain(`private/franchises/${id}/cover/`);
    await expect(
      readFranchiseCover(db, id, undefined, storage),
    ).resolves.toBeNull();
    const preview = await readFranchiseCover(db, id, staff, storage);
    expect(preview?.contentType).toBe("image/webp");
    expect(await sharp(preview!.body).metadata()).toMatchObject({
      width: 400,
      height: 225,
    });
    const title = await db.title.create({
      data: {
        title: "Cover test",
        slug: `cover-${marker}`,
        type: "MOVIE",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        movie: { create: {} },
        franchises: { create: { franchiseId: id } },
      },
    });
    expect((await findPublicFranchise(db, id))?.artworkUrl).toBe(
      `/api/franchises/${id}/cover?v=${original.jobId}`,
    );
    await expect(
      readFranchiseCover(db, id, undefined, storage),
    ).resolves.toMatchObject({ contentType: "image/webp" });

    const shared = await db.collection.create({
      data: {
        name: marker,
        slug: marker,
        source: "EDITORIAL",
        coverObjectKey: key,
      },
    });
    const replacement = await updateFranchiseCover(
      db,
      staff,
      id,
      image,
      req,
      storage,
    );
    await processCoverFixture(db, storage, replacement);
    expect(objects.has(key)).toBe(true);
    expect(objects.size).toBe(2);
    await updateFranchiseCover(db, staff, id, null, req, storage);
    await cleanCoversFixture(db, storage);
    expect([...objects.keys()]).toEqual([key]);
    await expect(
      readFranchiseCover(db, id, staff, storage),
    ).resolves.toBeNull();

    const latest = await updateFranchiseCover(
      db,
      staff,
      id,
      image,
      req,
      storage,
    );
    await processCoverFixture(db, storage, latest);
    const beforeArchive = await service.get(staff, id);
    if (!beforeArchive) throw new Error("Missing franchise");
    await service.mutate(
      staff,
      id,
      { action: "archive", revision: beforeArchive.revision, confirmed: true },
      req,
    );
    await expect(
      readFranchiseCover(db, id, undefined, storage),
    ).resolves.toBeNull();
    await expect(
      updateFranchiseCover(db, staff, id, null, req, storage),
    ).rejects.toBeInstanceOf(CoverTargetUnavailableError);
    const archived = await service.get(staff, id);
    if (!archived) throw new Error("Missing archived franchise");
    await service.mutate(
      staff,
      id,
      { action: "delete", revision: archived.revision, confirmed: true },
      req,
    );
    await cleanCoversFixture(db, storage);
    expect([...objects.keys()]).toEqual([key]);
    expect(
      await db.collection.findUnique({
        where: { id: shared.id },
        select: { coverObjectKey: true },
      }),
    ).toEqual({ coverObjectKey: key });
    expect(await db.title.count({ where: { id: title.id } })).toBe(1);
    const audit = await db.adminAuditEvent.findMany({
      where: {
        targetId: id,
        action: { startsWith: "catalogue.franchise.cover_" },
      },
    });
    expect(audit.map(({ action }) => action)).toContain(
      "catalogue.franchise.cover_removed",
    );
  });
});

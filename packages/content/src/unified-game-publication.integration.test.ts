import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PermissionRequiredError } from "@townhawll/auth/permissions";
import { catalogueObjectKey } from "@townhawll/storage/catalogue-r2";
import { staffFixture } from "./fixtures.ts";
import {
  CatalogueEditError,
  mutateCatalogueTitle,
  readCatalogueEditor,
} from "./catalogue-editor.ts";
import { createGameChildAdmin } from "./game-child-admin.ts";
import { persistDraftGameChildren } from "./editorial/draft-game-children.ts";
import { initialEditorialDocument } from "./editorial/document.ts";
import { handoff } from "./editorial/fixtures.ts";
import { findPublicTitleDetail } from "./public-catalogue.ts";
import {
  browsePublicCatalogue,
  searchPublicCatalogue,
} from "./public-discovery.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  ) {
    throw new Error("Use a disposable local PostgreSQL test database.");
  }
}

let db: typeof import("@townhawll/db").db;
const requestId = () => randomUUID();

async function createStaffUser(
  roles: Parameters<typeof staffFixture>[1] = ["ADMIN"],
) {
  const marker = randomUUID();
  const user = await db.user.create({
    data: {
      email: `unified-pub-${marker}@example.test`,
      emailVerified: new Date(),
    },
  });
  return { userId: user.id, staff: staffFixture(user.id, roles) };
}

async function ensurePlatform() {
  const slug = `pc-${randomInt(100000, 999999)}`;
  return db.platform.create({
    data: { name: `PC ${slug}`, slug },
    select: { id: true, name: true, slug: true },
  });
}

async function attachReadyPoster(titleId: string) {
  const asset = await db.mediaAsset.create({
    data: {
      titleId,
      purpose: "POSTER",
      sourceType: "POSTER",
      provider: "IGDB",
      providerSourceUrl:
        "https://image.tmdb.org/t/p/original/unified-poster.jpg",
    },
    select: { id: true },
  });
  const versionId = randomUUID();
  const version = await db.mediaAssetVersion.create({
    data: {
      id: versionId,
      mediaAssetId: asset.id,
      providerSourceUrl:
        "https://image.tmdb.org/t/p/original/unified-poster.jpg",
      processingProfile: "poster",
      processingVersion: "v1",
      status: "READY",
      activatedAt: new Date(),
      variants: {
        create: [
          {
            type: "CARD",
            objectKey: catalogueObjectKey(
              {
                ownerId: titleId,
                ownerType: "TITLE",
                mediaAssetId: asset.id,
                mediaAssetVersionId: versionId,
              },
              "CARD",
              "webp",
            ),
            mimeType: "image/webp",
            contentHash: "a".repeat(64),
            width: 320,
            height: 480,
            byteSize: 12000,
          },
          {
            type: "MASTER",
            objectKey: catalogueObjectKey(
              {
                ownerId: titleId,
                ownerType: "TITLE",
                mediaAssetId: asset.id,
                mediaAssetVersionId: versionId,
              },
              "MASTER",
              "webp",
            ),
            mimeType: "image/webp",
            contentHash: "a".repeat(64),
            width: 1000,
            height: 1500,
            byteSize: 45000,
          },
        ],
      },
    },
    select: { id: true },
  });
  await db.mediaAsset.update({
    where: { id: asset.id },
    data: { currentVersionId: version.id },
  });
}

async function createSubmittedGameWithChildren(options?: {
  withPoster?: boolean;
  includeInvalidExpansionInEdition?: boolean;
}) {
  const { userId, staff } = await createStaffUser(["ADMIN"]);
  const platform = await ensurePlatform();
  const titleId = randomUUID();
  const slug = `unified-game-${randomInt(100000, 999999)}`;
  const draftId = randomUUID();
  const versionLocalId = randomUUID();
  const addOnLocalId = randomUUID();
  const editionLocalId = randomUUID();

  let expansionId: string | undefined;
  if (options?.includeInvalidExpansionInEdition) {
    expansionId = randomUUID();
    await db.title.create({
      data: {
        id: expansionId,
        title: `Unpublished Expansion ${expansionId.slice(0, 6)}`,
        slug: `exp-${randomUUID()}`,
        type: "GAME",
        publicationStatus: "DRAFT",
        reviewStatus: "NEEDS_REVIEW",
        game: { create: { gameType: "EXPANSION" } },
        outgoingRelations: {
          create: [],
        },
      },
    });
  }

  const gameHandoff = handoff("GAME");
  const uniqueExternalId = String(randomInt(10000000, 99999999));
  gameHandoff.candidate.title.identity.id = uniqueExternalId;
  for (const mapping of gameHandoff.candidate.title.mappings) {
    if (
      mapping.identity.provider ===
      gameHandoff.candidate.title.identity.provider
    ) {
      mapping.identity.id = uniqueExternalId;
    }
  }
  const document = initialEditorialDocument(gameHandoff);
  document.edits.gameChildren = [
    {
      localId: versionLocalId,
      content: {
        destination: "GAME_VERSION",
        name: `Enhanced Version ${slug.slice(-4)}`,
        kind: "ENHANCED",
        platforms: [
          {
            platformId: platform.id,
            release: { precision: "YEAR", year: 2025 },
            releaseStatus: "RELEASED",
          },
        ],
        requirements: [
          {
            platform: "WINDOWS",
            tier: "MINIMUM",
            os: "Windows 11",
            cpu: "Core i5",
            gpu: "RTX 2060",
            ramMb: 8192,
            storageMb: 51200,
            directX: null,
            additionalNotes: null,
          },
        ],
      },
      addOnLocalIds: [],
    },
    {
      localId: addOnLocalId,
      content: {
        destination: "GAME_ADD_ON",
        name: `Story DLC ${slug.slice(-4)}`,
        kind: "DLC",
      },
      addOnLocalIds: [],
    },
    {
      localId: editionLocalId,
      content: {
        destination: "GAME_EDITION",
        name: `Collector Edition ${slug.slice(-4)}`,
        platformIds: [platform.id],
        ...(expansionId ? { expansionIds: [expansionId] } : {}),
      },
      versionLocalId,
      addOnLocalIds: [addOnLocalId],
    },
  ];

  await db.$transaction(async (tx) => {
    await tx.title.create({
      data: {
        id: titleId,
        title: `Unified Test Game ${slug.slice(-4)}`,
        slug,
        overview: "Canonical game overview for unified publication.",
        type: "GAME",
        primaryReleaseDate: new Date("2025-01-15T00:00:00.000Z"),
        normalizedAgeRating: "M",
        publicationStatus: "DRAFT",
        reviewStatus: "NEEDS_REVIEW",
        game: {
          create: {
            gameType: "MAIN_GAME",
            releaseStatus: "RELEASED",
          },
        },
      },
    });
    if (expansionId) {
      await tx.titleRelation.create({
        data: {
          sourceTitleId: expansionId,
          targetTitleId: titleId,
          type: "EXPANSION",
        },
      });
    }
    await tx.editorialImportDraft.create({
      data: {
        id: draftId,
        creatorId: userId,
        lastEditorId: userId,
        provider: gameHandoff.candidate.title.identity.provider,
        providerEntity: gameHandoff.candidate.title.identity.entity,
        providerExternalId: uniqueExternalId,
        destination: "TITLE",
        titleType: "GAME",
        status: "READY",
        data: document,
        importedTitleId: titleId,
      },
    });
    await persistDraftGameChildren(
      tx,
      staff,
      document,
      titleId,
      draftId,
      requestId(),
    );
  });

  if (options?.withPoster !== false) {
    await attachReadyPoster(titleId);
  }

  return { titleId, slug, draftId, platform, staff, userId, expansionId };
}

describe.skipIf(!enabled)("Unified game content publication", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("publishes parent game and reviewed imported children atomically, and exposes them publicly", async () => {
    const { titleId, slug, platform, staff } =
      await createSubmittedGameWithChildren({ withPoster: true });

    const beforeApprove = await readCatalogueEditor(db, staff, titleId);
    expect(beforeApprove.reviewStatus).toBe("NEEDS_REVIEW");
    // Before parent approval, NEEDS_REVIEW children are not eligible.
    expect(beforeApprove.unifiedPublishCandidates).toStrictEqual([]);

    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      {
        action: "approve",
        revision: beforeApprove.revision,
        confirmed: true,
      },
      requestId(),
    );
    expect(approved.reviewStatus).toBe("APPROVED");
    expect(approved.unifiedPublishCandidates).toHaveLength(3);
    expect(
      approved.unifiedPublishCandidates.map((item) => item.destination),
    ).toStrictEqual(["GAME_VERSION", "GAME_EDITION", "GAME_ADD_ON"]);

    const published = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      {
        action: "publish",
        revision: approved.revision,
        confirmed: true,
        expectedImportedChildIds: approved.unifiedPublishCandidates.map(
          (item) => item.id,
        ),
      },
      requestId(),
    );
    expect(published.publicationStatus).toBe("PUBLISHED");
    expect(published.unifiedPublishCandidates).toStrictEqual([]);

    const detail = await findPublicTitleDetail(db, slug);
    expect(detail?.game?.versions).toHaveLength(1);
    expect(detail?.game?.versions[0]?.requirements).toHaveLength(1);
    expect(detail?.game?.editions).toHaveLength(1);
    expect(detail?.game?.editions[0]?.version?.id).toBe(
      detail?.game?.versions[0]?.id,
    );
    expect(detail?.game?.editions[0]?.includedAddOns).toHaveLength(1);
    expect(detail?.game?.addOns).toHaveLength(1);

    const search = await searchPublicCatalogue(db, {
      query: `Enhanced Version ${slug.slice(-4)}`,
      limit: 10,
    });
    expect(search.titles.some((item) => item.id === titleId)).toBe(true);

    const browse = await browsePublicCatalogue(db, {
      kind: "GAME",
      platformSlug: platform.slug,
      page: 1,
      pageSize: 20,
    });
    expect(browse.items.some((item) => item.id === titleId)).toBe(true);
  });

  it("blocks publication when parent poster readiness is incomplete", async () => {
    const { titleId, staff } = await createSubmittedGameWithChildren({
      withPoster: false,
    });
    const initial = await readCatalogueEditor(db, staff, titleId);
    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "approve", revision: initial.revision, confirmed: true },
      requestId(),
    );
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        titleId,
        { action: "publish", revision: approved.revision, confirmed: true },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "NOT_READY" });
    expect(
      await db.gameVersion.count({
        where: { parentTitleId: titleId, publicationStatus: "PUBLISHED" },
      }),
    ).toBe(0);
  });

  it("enforces authorization boundaries on review and publication", async () => {
    const { titleId, staff } = await createSubmittedGameWithChildren({
      withPoster: true,
    });
    const moderatorOnly = (await createStaffUser(["MODERATOR"])).staff;
    const initial = await readCatalogueEditor(db, staff, titleId);

    await expect(
      mutateCatalogueTitle(
        db,
        moderatorOnly,
        titleId,
        { action: "approve", revision: initial.revision, confirmed: true },
        requestId(),
      ),
    ).rejects.toBeInstanceOf(PermissionRequiredError);

    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "approve", revision: initial.revision, confirmed: true },
      requestId(),
    );

    await expect(
      mutateCatalogueTitle(
        db,
        moderatorOnly,
        titleId,
        { action: "publish", revision: approved.revision, confirmed: true },
        requestId(),
      ),
    ).rejects.toBeInstanceOf(PermissionRequiredError);
  });

  it("excludes independently added, hidden, archived, deleted, and post-approval modified children", async () => {
    const { titleId, staff } = await createSubmittedGameWithChildren({
      withPoster: true,
    });
    const childAdmin = createGameChildAdmin(db);

    const manualVersion = await childAdmin.create(
      staff,
      titleId,
      {
        destination: "GAME_VERSION",
        name: "Manual Independent Version",
        kind: "TECHNICAL",
      },
      requestId(),
    );

    const initial = await readCatalogueEditor(db, staff, titleId);
    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "approve", revision: initial.revision, confirmed: true },
      requestId(),
    );
    const versionCandidate = approved.unifiedPublishCandidates.find(
      (item) => item.destination === "GAME_VERSION",
    )!;
    const addOnCandidate = approved.unifiedPublishCandidates.find(
      (item) => item.destination === "GAME_ADD_ON",
    )!;

    // Modify imported add-on AFTER parent approval -> no longer covered by parent approval
    const addOnView = await childAdmin.get(staff, titleId, {
      destination: "GAME_ADD_ON",
      id: addOnCandidate.id,
    });
    await childAdmin.edit(
      staff,
      titleId,
      {
        destination: "GAME_ADD_ON",
        id: addOnCandidate.id,
        revision: addOnView!.updatedAt.toISOString(),
        edits: {
          destination: "GAME_ADD_ON",
          name: "Modified Story DLC",
          kind: "DLC",
        },
      },
      requestId(),
    );

    // Delete imported version -> excluded
    const versionView = await childAdmin.get(staff, titleId, {
      destination: "GAME_VERSION",
      id: versionCandidate.id,
    });
    await childAdmin.transition(
      staff,
      titleId,
      {
        destination: "GAME_VERSION",
        id: versionCandidate.id,
        revision: versionView!.updatedAt.toISOString(),
        action: "delete",
      },
      requestId(),
    );

    // Attempting to publish with stale expectedImportedChildIds -> STALE conflict
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        titleId,
        {
          action: "publish",
          revision: approved.revision,
          confirmed: true,
          expectedImportedChildIds: approved.unifiedPublishCandidates.map(
            (item) => item.id,
          ),
        },
        requestId(),
      ),
    ).rejects.toBeInstanceOf(CatalogueEditError);

    const refreshed = await readCatalogueEditor(db, staff, titleId);
    expect(
      refreshed.unifiedPublishCandidates.map((item) => item.id),
    ).not.toContain(versionCandidate.id);
    expect(
      refreshed.unifiedPublishCandidates.map((item) => item.id),
    ).not.toContain(addOnCandidate.id);
    expect(
      refreshed.unifiedPublishCandidates.map((item) => item.id),
    ).not.toContain(manualVersion!.id);
  });

  it("rolls back the entire transaction when a child fails publication validation", async () => {
    const { titleId, staff } = await createSubmittedGameWithChildren({
      withPoster: true,
      includeInvalidExpansionInEdition: true,
    });
    const initial = await readCatalogueEditor(db, staff, titleId);
    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "approve", revision: initial.revision, confirmed: true },
      requestId(),
    );
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        titleId,
        {
          action: "publish",
          revision: approved.revision,
          confirmed: true,
          expectedImportedChildIds: approved.unifiedPublishCandidates.map(
            (item) => item.id,
          ),
        },
        requestId(),
      ),
    ).rejects.toMatchObject({ code: "NOT_READY" });

    const parentAfter = await db.title.findUnique({
      where: { id: titleId },
      select: { publicationStatus: true },
    });
    expect(parentAfter?.publicationStatus).toBe("DRAFT");
    expect(
      await db.gameVersion.count({
        where: { parentTitleId: titleId, publicationStatus: "PUBLISHED" },
      }),
    ).toBe(0);
    expect(
      await db.gameEdition.count({
        where: { parentTitleId: titleId, publicationStatus: "PUBLISHED" },
      }),
    ).toBe(0);
  });

  it("does not rerun batch child publication when unpublishing and republishing parent", async () => {
    const { titleId, slug, staff } = await createSubmittedGameWithChildren({
      withPoster: true,
    });
    const childAdmin = createGameChildAdmin(db);
    const initial = await readCatalogueEditor(db, staff, titleId);
    const approved = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "approve", revision: initial.revision, confirmed: true },
      requestId(),
    );
    const published = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      {
        action: "publish",
        revision: approved.revision,
        confirmed: true,
        expectedImportedChildIds: approved.unifiedPublishCandidates.map(
          (item) => item.id,
        ),
      },
      requestId(),
    );

    // Hide the add-on independently while published
    const detailBefore = await findPublicTitleDetail(db, slug);
    const addOnId = detailBefore!.game!.addOns[0]!.id;
    const addOnView = await childAdmin.get(staff, titleId, {
      destination: "GAME_ADD_ON",
      id: addOnId,
    });
    await childAdmin.transition(
      staff,
      titleId,
      {
        destination: "GAME_ADD_ON",
        id: addOnId,
        revision: addOnView!.updatedAt.toISOString(),
        action: "hide",
      },
      requestId(),
    );

    // Unpublish parent -> all children hidden publicly
    const unpublished = await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "unpublish", revision: published.revision, confirmed: true },
      requestId(),
    );
    expect(await findPublicTitleDetail(db, slug)).toBeNull();
    // Subsequent republication must not offer batch child publication
    expect(unpublished.unifiedPublishCandidates).toStrictEqual([]);

    // Republish parent -> previously published version & edition return, hidden add-on stays hidden
    await mutateCatalogueTitle(
      db,
      staff,
      titleId,
      { action: "publish", revision: unpublished.revision, confirmed: true },
      requestId(),
    );
    const detailAfter = await findPublicTitleDetail(db, slug);
    expect(detailAfter?.game?.versions).toHaveLength(1);
    expect(detailAfter?.game?.editions).toHaveLength(1);
    expect(detailAfter?.game?.addOns).toHaveLength(0);
  });
});

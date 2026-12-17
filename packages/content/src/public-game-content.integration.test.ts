import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}

let db: typeof import("@townhawll/db").db;

describe.skipIf(!enabled)("public game content integration", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("enforces child visibility, separates base/version requirements, filters edition membership, and deduplicates independent relationships", async () => {
    const marker = randomUUID().slice(0, 8);
    const pc = await db.platform.create({
      data: { name: `PC ${marker}`, slug: `pc-${marker}` },
    });
    const ps5 = await db.platform.create({
      data: { name: `PS5 ${marker}`, slug: `ps5-${marker}` },
    });
    const switchPlat = await db.platform.create({
      data: { name: `Switch ${marker}`, slug: `switch-${marker}` },
    });

    const parent = await db.title.create({
      data: {
        slug: `gta-v-${marker}`,
        title: `Grand Theft Auto V ${marker}`,
        type: "GAME",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        primaryReleaseDate: new Date("2013-09-17T00:00:00Z"),
        game: { create: { gameType: "MAIN_GAME", releaseStatus: "RELEASED" } },
        gamePlatforms: {
          create: {
            platformId: pc.id,
            releaseDate: new Date("2015-04-14T00:00:00Z"),
            releaseStatus: "RELEASED",
          },
        },
        requirements: {
          create: {
            platform: "WINDOWS",
            tier: "MINIMUM",
            os: "Windows 7",
            ramMb: 4096,
          },
        },
      },
    });

    const pubExpansion = await db.title.create({
      data: {
        slug: `gta-online-${marker}`,
        title: `Grand Theft Auto Online ${marker}`,
        type: "GAME",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        game: {
          create: {
            gameType: "STANDALONE_EXPANSION",
            releaseStatus: "RELEASED",
          },
        },
      },
    });
    const draftExpansion = await db.title.create({
      data: {
        slug: `hidden-exp-${marker}`,
        title: `Hidden Expansion ${marker}`,
        type: "GAME",
        publicationStatus: "DRAFT",
        reviewStatus: "NEEDS_REVIEW",
        game: {
          create: { gameType: "EXPANSION", releaseStatus: "RELEASED" },
        },
      },
    });
    const legacyDlcTitle = await db.title.create({
      data: {
        slug: `legacy-dlc-${marker}`,
        title: `Legacy DLC ${marker}`,
        type: "GAME",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        game: { create: { gameType: "DLC", releaseStatus: "RELEASED" } },
      },
    });

    await db.titleRelation.createMany({
      data: [
        {
          sourceTitleId: pubExpansion.id,
          targetTitleId: parent.id,
          type: "STANDALONE_EXPANSION",
        },
        {
          sourceTitleId: legacyDlcTitle.id,
          targetTitleId: parent.id,
          type: "DLC",
        },
      ],
    });

    const pubVersion = await db.gameVersion.create({
      data: {
        parentTitleId: parent.id,
        name: `GTA V Enhanced ${marker}`,
        kind: "ENHANCED",
        description: "Ray-traced upgrade",
        releaseDate: new Date("2025-03-04T00:00:00Z"),
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        platforms: {
          create: {
            platformId: ps5.id,
            releaseDate: new Date("2025-03-04T00:00:00Z"),
            releaseStatus: "RELEASED",
          },
        },
        requirements: {
          create: {
            platform: "WINDOWS",
            tier: "RECOMMENDED",
            os: "Windows 11",
            ramMb: 16384,
          },
        },
      },
    });
    const hiddenVersion = await db.gameVersion.create({
      data: {
        parentTitleId: parent.id,
        name: `Hidden Version ${marker}`,
        kind: "TECHNICAL",
        publicationStatus: "HIDDEN",
        reviewStatus: "APPROVED",
      },
    });
    const deletedVersion = await db.gameVersion.create({
      data: {
        parentTitleId: parent.id,
        name: `Deleted Version ${marker}`,
        kind: "REMASTER",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        deletedAt: new Date(),
      },
    });

    const pubAddOn = await db.gameAddOn.create({
      data: {
        parentTitleId: parent.id,
        name: `Criminal Enterprise Pack ${marker}`,
        kind: "DLC",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
      },
    });
    const draftAddOn = await db.gameAddOn.create({
      data: {
        parentTitleId: parent.id,
        name: `Draft Bonus ${marker}`,
        kind: "BONUS_CONTENT",
        publicationStatus: "DRAFT",
        reviewStatus: "NEEDS_REVIEW",
      },
    });

    const pubEdition = await db.gameEdition.create({
      data: {
        parentTitleId: parent.id,
        versionId: pubVersion.id,
        name: `Premium Edition ${marker}`,
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        platforms: { create: { platformId: switchPlat.id } },
        expansions: {
          create: [
            { expansionTitleId: pubExpansion.id },
            { expansionTitleId: draftExpansion.id },
          ],
        },
        addOns: {
          create: [
            { addOn: { connect: { id: pubAddOn.id } } },
            { addOn: { connect: { id: draftAddOn.id } } },
          ],
        },
      },
    });
    const hiddenEdition = await db.gameEdition.create({
      data: {
        parentTitleId: parent.id,
        versionId: hiddenVersion.id,
        name: `Hidden Edition ${marker}`,
        publicationStatus: "ARCHIVED",
        reviewStatus: "APPROVED",
      },
    });

    // Unpublished parent hides even published children
    const unpublishedParent = await db.title.create({
      data: {
        slug: `unpub-${marker}`,
        title: `Unpublished Parent ${marker}`,
        type: "GAME",
        publicationStatus: "DRAFT",
        reviewStatus: "NEEDS_REVIEW",
        game: { create: { gameType: "MAIN_GAME", releaseStatus: "UPCOMING" } },
      },
    });
    await db.gameVersion.create({
      data: {
        parentTitleId: unpublishedParent.id,
        name: `Orphaned Public Version ${marker}`,
        kind: "ENHANCED",
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
      },
    });

    const detail = await findPublicTitleDetail(db, parent.slug);
    expect(detail).not.toBeNull();
    expect(detail!.game?.requirements).toMatchObject([
      { platform: "WINDOWS", tier: "MINIMUM", os: "Windows 7" },
    ]);
    expect(detail!.game?.versions).toHaveLength(1);
    expect(detail!.game?.versions[0]).toMatchObject({
      id: pubVersion.id,
      name: `GTA V Enhanced ${marker}`,
      kind: "ENHANCED",
      requirements: [
        { platform: "WINDOWS", tier: "RECOMMENDED", os: "Windows 11" },
      ],
    });
    expect(detail!.game?.versions[0]?.platformReleases[0]?.platform.slug).toBe(
      ps5.slug,
    );
    expect(detail!.game?.editions).toHaveLength(1);
    expect(detail!.game?.editions[0]).toMatchObject({
      id: pubEdition.id,
      includesBaseGame: true,
      version: { id: pubVersion.id, name: `GTA V Enhanced ${marker}` },
      includedExpansions: [{ id: pubExpansion.id }],
      includedAddOns: [{ id: pubAddOn.id }],
      platforms: [{ slug: switchPlat.slug }],
    });
    expect(detail!.game?.addOns).toHaveLength(1);
    expect(detail!.game?.addOns[0]?.id).toBe(pubAddOn.id);
    expect(detail!.relationships.map((r) => r.title.id)).toEqual([
      pubExpansion.id,
    ]);
    expect(
      detail!.game?.versions.some(
        (v) => v.id === hiddenVersion.id || v.id === deletedVersion.id,
      ),
    ).toBe(false);
    expect(detail!.game?.editions.some((e) => e.id === hiddenEdition.id)).toBe(
      false,
    );
    expect(await findPublicTitleDetail(db, unpublishedParent.slug)).toBeNull();

    // Phase 2: Search matches visible children and returns parent once; hides unpublished
    const byVersion = await searchPublicCatalogue(db, {
      query: `Enhanced ${marker}`,
    });
    expect(byVersion.titles.map((t) => t.id)).toEqual([parent.id]);
    expect(byVersion.titles[0]?.matchedContent).toEqual([
      { kind: "VERSION", id: pubVersion.id, name: pubVersion.name },
    ]);

    const byEdition = await searchPublicCatalogue(db, {
      query: `Premium Edition ${marker}`,
    });
    expect(byEdition.titles.map((t) => t.id)).toEqual([parent.id]);

    const byAddOn = await searchPublicCatalogue(db, {
      query: `Criminal Enterprise Pack ${marker}`,
    });
    expect(byAddOn.titles.map((t) => t.id)).toEqual([parent.id]);

    const byHidden = await searchPublicCatalogue(db, {
      query: `Hidden Version ${marker}`,
    });
    expect(byHidden.titles).toHaveLength(0);

    const byOrphaned = await searchPublicCatalogue(db, {
      query: `Orphaned Public Version ${marker}`,
    });
    expect(byOrphaned.titles).toHaveLength(0);

    // Phase 3: Browse platform filtering matches base + published version, excludes edition & hidden
    const browsePc = await browsePublicCatalogue(db, { platformSlug: pc.slug });
    expect(browsePc.total).toBe(1);
    expect(browsePc.items.map((t) => t.id)).toEqual([parent.id]);

    const browsePs5 = await browsePublicCatalogue(db, {
      platformSlug: ps5.slug,
    });
    expect(browsePs5.total).toBe(1);
    expect(browsePs5.items.map((t) => t.id)).toEqual([parent.id]);

    const browseSwitch = await browsePublicCatalogue(db, {
      platformSlug: switchPlat.slug,
    });
    expect(browseSwitch.total).toBe(0);
  });
});

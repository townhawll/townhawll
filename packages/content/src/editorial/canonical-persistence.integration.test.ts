import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { providerMappingKey } from "@townhawll/integrations/identity";
import { mediaCandidateKey } from "@townhawll/integrations/selection";
import type { MediaCandidate } from "@townhawll/integrations/contracts";
import { staffFixture } from "../fixtures.ts";
import {
  mutateCatalogueTitle,
  readCatalogueEditor,
  searchCatalogueEntities,
} from "../catalogue-editor.ts";
import { createEditorialService } from "./service.ts";
import { createEditorialRepository } from "./repository.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import { searchCatalogueFranchises } from "./franchise-discovery.ts";
import type { MediaDispatchScheduler } from "../media-dispatch.ts";
import { reserveSelectedArtwork } from "../catalogue-media.ts";
import { executeCatalogueMediaAction } from "../catalogue-editor-media.ts";
import { handoff } from "./fixtures.ts";
import { checkCatalogueDuplicates } from "../repository.ts";
import type {
  DraftGameChild,
  RelatedGameCandidate,
} from "../game-child-contracts.ts";
import {
  claimCatalogueProviderIdentities,
  lookupCatalogueProviderMappings,
} from "../provider-identity-repository.ts";
import {
  editPersonBiography,
  editorialField,
  initialEditorialDocument,
  missing,
  values,
} from "./document.ts";
import { createRelatedGameDiscovery } from "./related-game-discovery.ts";
import {
  persistDraftGameChildren,
  validateDraftGameChildren,
} from "./draft-game-children.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
const externalId = () => String(randomInt(1000000, 2000000000));
let db: typeof import("@townhawll/db").db;
let repository: ReturnType<typeof createEditorialRepository>;
async function setup(schedule?: MediaDispatchScheduler) {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, emailVerified: new Date() },
  });
  const staff = staffFixture(user.id, ["CONTENT_EDITOR"]);
  const service = createEditorialService({
    requireStaff: () => Promise.resolve(staff),
    repository: schedule
      ? createEditorialRepository(db, undefined, schedule)
      : repository,
    rateLimit: () =>
      Promise.resolve({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
  });
  return { staff, service };
}

describe.skipIf(!enabled)("accepted editorial catalogue persistence", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    repository = createEditorialRepository(db);
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("discovers a bounded first hop, preserves provider links and reports archived identity matches", async () => {
    function source(
      type:
        | "MAIN_GAME"
        | "OTHER"
        | "EDITION"
        | "REMAKE"
        | "DLC"
        | "STANDALONE_EXPANSION",
    ) {
      const { candidate } = handoff("GAME", externalId());
      if (!("game" in candidate) || candidate.title.type !== "GAME")
        throw new Error("Expected a game.");
      candidate.title.metadata.gameType = type;
      return candidate;
    }
    const base = source("MAIN_GAME"),
      port = source("EDITION"),
      edition = source("EDITION"),
      special = source("EDITION"),
      bonus = source("DLC"),
      standalone = source("STANDALONE_EXPANSION"),
      conflicted = source("REMAKE"),
      online = source("MAIN_GAME"),
      mod = source("OTHER"),
      remake = source("REMAKE"),
      bundle = source("MAIN_GAME");
    const provenance = base.title.mappings[0]!;
    port.game.sourceGameType = editorialField(
      "Expanded Game",
      port.title.mappings[0]!,
    );
    mod.game.sourceGameType = editorialField("Mod", mod.title.mappings[0]!);
    const missingId = externalId();
    base.game.relationships = editorialField(
      (
        [
          { title: port.title, type: "RELATED", field: "ports" },
          { title: port.title, type: "EDITION", field: "expanded_games" },
          { title: special.title, type: "EDITION", field: "expanded_games" },
          { title: bonus.title, type: "DLC", field: "dlcs" },
          { title: conflicted.title, type: "DLC", field: "dlcs" },
          {
            title: standalone.title,
            type: "STANDALONE_EXPANSION",
            field: "standalone_expansions",
          },
          { title: remake.title, type: "REMAKE", field: "remakes" },
          { title: online.title, type: "SPIN_OFF", field: "provider" },
          { title: mod.title, type: "RELATED", field: "forks" },
          { title: bundle.title, type: "RELATED", field: "bundles" },
          {
            title: {
              ...edition.title,
              identity: { provider: "IGDB", entity: "game", id: missingId },
            },
            type: "EDITION",
            field: "expanded_games",
          },
        ] as const
      ).map(({ title, type, field }) => ({
        sourceIdentity:
          field === "bundles" || field === "dlcs"
            ? base.title.identity
            : title.identity,
        targetIdentity:
          field === "bundles" || field === "dlcs"
            ? title.identity
            : base.title.identity,
        type,
        sourceField: field,
        relatedName: editorialField(title.title, provenance),
        provenance,
      })),
      provenance,
    );
    edition.game.relationships = editorialField(
      [
        {
          sourceIdentity: edition.title.identity,
          targetIdentity: base.title.identity,
          type: "EDITION",
          sourceField: "parent_game",
          relatedName: editorialField(base.title.title, provenance),
          provenance,
        },
        {
          sourceIdentity: edition.title.identity,
          targetIdentity: port.title.identity,
          type: "EDITION",
          sourceField: "version_parent",
          relatedName: editorialField(port.title.title, provenance),
          provenance,
        },
      ],
      provenance,
    );
    const parent = await db.title.create({
      data: {
        title: "Fixture game",
        slug: randomUUID(),
        type: "GAME",
        game: { create: {} },
      },
    });
    const archived = await db.gameVersion.create({
      data: {
        name: "Archived port",
        kind: "TECHNICAL",
        parentTitleId: parent.id,
        publicationStatus: "ARCHIVED",
        deletedAt: new Date(),
        providerMappings: { create: providerMappingKey(port.title.identity) },
      },
    });
    const calls: string[][] = [];
    const discovery = createRelatedGameDiscovery(db, {
      game: () => Promise.resolve(base),
      children: () => Promise.resolve({ games: [edition], truncated: false }),
      games: (ids) => {
        calls.push([...ids]);
        return Promise.resolve([
          port,
          special,
          bonus,
          conflicted,
          standalone,
          remake,
          online,
          mod,
        ]);
      },
      supplement: () =>
        Promise.reject(new Error("Steam must not be fetched without evidence")),
    });
    const result = await discovery.fromSource(base);
    expect(calls).toEqual([
      [port, special, bonus, conflicted, standalone, remake, online, mod]
        .map(({ title }) => title.identity.id)
        .concat(missingId),
    ]);
    expect(result.candidates).toMatchObject([
      {
        id: edition.title.identity.id,
        versionCandidateId: port.title.identity.id,
        proposed: { destination: "GAME_EDITION" },
      },
      {
        id: port.title.identity.id,
        proposed: { destination: "GAME_VERSION", requirements: [] },
      },
      {
        id: special.title.identity.id,
        proposed: { destination: "GAME_EDITION" },
        relationshipEvidence: [
          {
            sourceIdentity: special.title.identity,
            targetIdentity: base.title.identity,
            sourceField: "expanded_games",
            provenance: { identity: base.title.identity },
          },
        ],
      },
      {
        id: bonus.title.identity.id,
        proposed: { destination: "GAME_ADD_ON" },
        relationshipEvidence: [
          {
            sourceIdentity: base.title.identity,
            targetIdentity: bonus.title.identity,
            sourceField: "dlcs",
          },
        ],
      },
    ]);
    expect(result.independent).toMatchObject([
      { identity: standalone.title.identity },
      { identity: remake.title.identity },
      { identity: online.title.identity },
    ]);
    expect(result.needsReview).toMatchObject([
      {
        identity: conflicted.title.identity,
        candidateId: conflicted.title.identity.id,
        reason: "CONFLICTING_EVIDENCE",
      },
    ]);
    expect(result.reviewCandidates).toMatchObject([
      {
        id: conflicted.title.identity.id,
        requiresClassification: true,
        destinations: ["GAME_ADD_ON", "GAME_VERSION", "GAME_EDITION"],
      },
    ]);
    expect(result.excludedIds).toEqual([
      bundle.title.identity.id,
      mod.title.identity.id,
    ]);
    const reviewCandidate = result.reviewCandidates[0]!;
    const draft = initialEditorialDocument(handoff("GAME", externalId()));
    draft.relatedGameCandidates = [reviewCandidate];
    const correction: DraftGameChild = {
      localId: randomUUID(),
      candidateId: reviewCandidate.id,
      classificationReason: "Editorial confirmed this is a commercial edition.",
      content: {
        destination: "GAME_EDITION",
        name: reviewCandidate.proposed.name,
      },
      addOnLocalIds: [],
    };
    draft.edits.gameChildren = [correction];
    const userId = randomUUID();
    await expect(
      validateDraftGameChildren(
        db,
        staffFixture(userId, ["CONTENT_EDITOR"]),
        draft,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      validateDraftGameChildren(db, staffFixture(userId, ["ADMIN"]), draft),
    ).resolves.toBeUndefined();
    expect(result.unavailableIds).toEqual([missingId]);
    expect(result.matches).toMatchObject([
      {
        id: archived.id,
        destination: "GAME_VERSION",
        publicationStatus: "ARCHIVED",
        deleted: true,
      },
    ]);
  });

  it("rolls back an already created parent, child and identity when a later edition write fails", async () => {
    const { staff } = await setup();
    const parentId = randomUUID(),
      newChild = randomUUID();
    const document = initialEditorialDocument(handoff("GAME", externalId()));
    const mapping = handoff("GAME", externalId()).candidate.title.mappings[0]!;
    document.relatedGameCandidates = [
      {
        id: "version",
        proposed: {
          destination: "GAME_VERSION",
          kind: "TECHNICAL",
          name: "Version",
        },
        destinations: ["GAME_VERSION"],
        claims: [mapping],
        evidence: ["ports"],
        providerCategory: "Port",
        requiresClassification: false,
      },
    ];
    document.edits.gameChildren = [
      {
        localId: newChild,
        candidateId: "version",
        content: document.relatedGameCandidates[0]!.proposed,
        addOnLocalIds: [],
      },
      {
        localId: randomUUID(),
        content: {
          destination: "GAME_EDITION",
          name: "Invalid edition",
          expansionIds: ["unknown-expansion"],
        },
        versionLocalId: newChild,
        addOnLocalIds: [],
      },
    ];
    await expect(
      db.$transaction(async (tx) => {
        await tx.title.create({
          data: {
            id: parentId,
            title: "Rollback fixture",
            slug: randomUUID(),
            type: "GAME",
            game: { create: {} },
          },
        });
        await persistDraftGameChildren(
          tx,
          staff,
          document,
          parentId,
          randomUUID(),
          randomUUID(),
        );
      }),
    ).rejects.toMatchObject({ code: "GAME_CHILD_INVALID" });
    expect(await db.title.count({ where: { id: parentId } })).toBe(0);
    expect(
      await db.gameVersion.count({ where: { parentTitleId: parentId } }),
    ).toBe(0);
    expect(
      await db.titleProviderMapping.findUnique({
        where: { provider_providerId: providerMappingKey(mapping.identity) },
      }),
    ).toBeNull();
  });

  it("refreshes draft candidates without overwriting edits and imports only selected children with the canonical title", async () => {
    const { staff } = await setup();
    const versionSource = handoff("GAME", externalId()).candidate.title
      .mappings[0]!;
    const excludedSource = handoff("GAME", externalId()).candidate.title
      .mappings[0]!;
    const expansionIdentity = {
      provider: "IGDB",
      entity: "game",
      id: externalId(),
    } as const;
    const expansion = await db.title.create({
      data: {
        title: "Existing expansion",
        slug: randomUUID(),
        type: "GAME",
        game: { create: { gameType: "EXPANSION" } },
        providerMappings: { create: providerMappingKey(expansionIdentity) },
      },
    });
    const candidates: RelatedGameCandidate[] = [
      {
        id: "provider-version",
        destinations: ["GAME_VERSION"],
        proposed: {
          destination: "GAME_VERSION",
          name: "Provider name",
          kind: "TECHNICAL",
        },
        claims: [versionSource],
        requiresClassification: false,
        providerCategory: "Port",
        evidence: ["ports"],
      },
      {
        id: "unselected",
        destinations: ["GAME_ADD_ON"],
        proposed: {
          destination: "GAME_ADD_ON",
          name: "Excluded bonus",
          kind: "DLC",
        },
        claims: [excludedSource],
        requiresClassification: false,
        providerCategory: "DLC",
        evidence: ["dlcs"],
      },
    ];
    const gameRepository = createEditorialRepository(db, async () => ({
      candidates: await Promise.resolve(structuredClone(candidates)),
      independent: [],
      needsReview: [],
      reviewCandidates: [],
      excludedIds: [],
      matches: [],
      truncated: false,
      unavailableIds: [],
      steamUnavailable: [],
      steamDeferred: [],
      reverseUnavailable: false,
    }));
    const service = createEditorialService({
      repository: gameRepository,
      requireStaff: () => Promise.resolve(staff),
      rateLimit: () =>
        Promise.resolve({
          allowed: true,
          remaining: 100,
          retryAfterSeconds: 0,
        }),
    });
    const version = randomUUID(),
      addOn = randomUUID(),
      edition = randomUUID();
    const selected: DraftGameChild[] = [
      {
        localId: version,
        candidateId: candidates[0]!.id,
        content: { ...candidates[0]!.proposed, name: "Editorial version name" },
        addOnLocalIds: [],
      },
      {
        localId: addOn,
        content: {
          destination: "GAME_ADD_ON",
          name: "Manual bonus",
          kind: "BONUS_CONTENT",
        },
        addOnLocalIds: [],
      },
      {
        localId: edition,
        content: {
          destination: "GAME_EDITION",
          name: "Manual edition",
          expansionIds: [expansion.id],
        },
        versionLocalId: version,
        addOnLocalIds: [addOn],
      },
    ];
    async function prepare(checkReferences: boolean) {
      const source = handoff("GAME", externalId());
      if (
        !("game" in source.candidate) ||
        source.candidate.title.type !== "GAME"
      )
        throw new Error("Game fixture required.");
      const title = source.candidate.title;
      title.metadata.gameType = "MAIN_GAME";
      const provenance = title.mappings[0]!;
      source.candidate.game.relationships = editorialField(
        [
          {
            sourceIdentity: expansionIdentity,
            targetIdentity: title.identity,
            type: "EXPANSION",
            sourceField: "expansions",
            relatedName: editorialField(expansion.title, provenance),
            provenance,
          },
          {
            sourceIdentity: expansionIdentity,
            targetIdentity: title.identity,
            type: "DLC",
            sourceField: "dlcs",
            relatedName: editorialField(expansion.title, provenance),
            provenance,
          },
        ],
        provenance,
      );
      const { draft } = await gameRepository.create(
        staff,
        source,
        randomUUID(),
      );
      const first = await gameRepository.refreshDraftGameChildren(
        staff,
        draft.id,
        draft.revision,
        randomUUID(),
      );
      const payload = {
        id: draft.id,
        revision: first.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          canonicalTaxonomy: {
            genreIds: ["genres:adventure"],
            keywordIds: [],
            keywordEvidence: [],
          },
          changes: {
            ...draft.document.edits.changes,
            title: { isAnime: editorialField(false, provenance) },
          },
          gameChildren: selected,
        },
      } satisfies Parameters<typeof gameRepository.save>[1];
      if (checkReferences)
        await expect(
          gameRepository.save(
            staff,
            {
              ...payload,
              edits: { ...payload.edits, gameChildren: selected.slice(1) },
            },
            randomUUID(),
          ),
        ).rejects.toMatchObject({ code: "GAME_CHILD_REFERENCE_INVALID" });
      const saved = await gameRepository.save(staff, payload, randomUUID());
      candidates[0]!.proposed.name = "Refreshed provider name";
      const refreshed = await gameRepository.refreshDraftGameChildren(
        staff,
        draft.id,
        saved.revision,
        randomUUID(),
      );
      expect(refreshed.candidates[0]?.proposed.name).toBe(
        "Refreshed provider name",
      );
      const loaded = await gameRepository.draftGameChildren(staff, draft.id);
      expect(loaded.selected).toEqual(selected);
      expect(loaded.eligibleExpansions).toEqual([
        { id: expansion.id, name: expansion.title },
      ]);
      await expect(
        gameRepository.save(staff, payload, randomUUID()),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const checked = await service.review(
        { action: "review", id: draft.id, revision: refreshed.revision },
        randomUUID(),
      );
      expect(checked.review.errors).toEqual([]);
      return {
        id: draft.id,
        revision: checked.draft.revision,
        identity: title.identity,
      };
    }
    const first = await prepare(true);
    const second = await prepare(false);
    const attempts = await Promise.allSettled(
      [first, second].map(({ id, revision }) =>
        service.submit({ action: "submit", id, revision }, randomUUID()),
      ),
    );
    const winnerIndex = attempts.findIndex(
      ({ status }) => status === "fulfilled",
    );
    expect(winnerIndex).toBeGreaterThanOrEqual(0);
    const success = attempts[winnerIndex]!;
    if (success.status !== "fulfilled")
      throw new Error("Expected a successful import.");
    expect(attempts[1 - winnerIndex]).toMatchObject({
      status: "rejected",
      reason: { code: "IMPORT_DUPLICATE" },
    });
    const losingDraft = [first, second][1 - winnerIndex]!;
    expect(
      await db.titleProviderMapping.findUnique({
        where: {
          provider_providerId: providerMappingKey(losingDraft.identity),
        },
      }),
    ).toBeNull();
    const resultTitleId = success.value.id;
    expect(
      await db.titleRelation.findMany({
        where: { sourceTitleId: expansion.id, targetTitleId: resultTitleId },
        select: { type: true },
      }),
    ).toEqual([{ type: "EXPANSION" }]);
    const imported = await db.gameVersion.findFirstOrThrow({
      where: { parentTitleId: resultTitleId },
    });
    expect(imported).toMatchObject({
      name: "Editorial version name",
      publicationStatus: "DRAFT",
      reviewStatus: "NEEDS_REVIEW",
    });
    const bundled = await db.gameEdition.findFirstOrThrow({
      where: { parentTitleId: resultTitleId },
      include: { addOns: { include: { addOn: true } }, expansions: true },
    });
    expect(bundled).toMatchObject({
      versionId: imported.id,
      expansions: [{ expansionTitleId: expansion.id }],
      addOns: [{ addOn: { name: "Manual bonus" } }],
    });
    expect(
      await db.titleProviderMapping.findUnique({
        where: {
          provider_providerId: providerMappingKey(excludedSource.identity),
        },
      }),
    ).toBeNull();
    expect(
      await db.catalogueImportOperation.count({ where: { resultTitleId } }),
    ).toBe(1);
    expect(
      await db.catalogueImportOperation.count({
        where: { parentTitleId: resultTitleId },
      }),
    ).toBe(0);
    expect(
      await db.adminAuditEvent.count({
        where: {
          action: "catalogue.game_child.imported",
          targetId: {
            in: [imported.id, bundled.id, bundled.addOns[0]!.addOnId],
          },
        },
      }),
    ).toBe(3);
  });

  it("arbitrates concurrent provider claims across canonical and child owners", async () => {
    const source = handoff("GAME", externalId());
    const identity = source.candidate.title.identity;
    const owner = await db.title.create({
      data: {
        type: "GAME",
        title: "Provider identity fixture",
        slug: randomUUID(),
        game: { create: {} },
      },
    });
    const version = await db.gameVersion.create({
      data: { parentTitleId: owner.id, name: "Enhanced", kind: "ENHANCED" },
    });
    const edition = await db.gameEdition.create({
      data: { parentTitleId: owner.id, versionId: version.id, name: "Deluxe" },
    });
    const addOn = await db.gameAddOn.create({
      data: { parentTitleId: owner.id, name: "Bonus", kind: "BONUS_CONTENT" },
    });
    const competingOwners = [
      { kind: "TITLE", id: owner.id },
      { kind: "GAME_VERSION", id: version.id },
      { kind: "GAME_EDITION", id: edition.id },
      { kind: "GAME_ADD_ON", id: addOn.id },
    ] as const;
    const results = await Promise.allSettled(
      competingOwners.map((target) =>
        db.$transaction((tx) =>
          claimCatalogueProviderIdentities(tx, target, [{ identity }]),
        ),
      ),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === "rejected")).toMatchObject(
      [
        { reason: { code: "P2002" } },
        { reason: { code: "P2002" } },
        { reason: { code: "P2002" } },
      ],
    );

    const childSource = handoff("GAME", externalId());
    const childIdentity = childSource.candidate.title.identity;
    await db.$transaction((tx) =>
      claimCatalogueProviderIdentities(
        tx,
        { kind: "GAME_EDITION", id: edition.id },
        [{ identity: childIdentity }],
      ),
    );
    await expect(
      lookupCatalogueProviderMappings(db, [childIdentity], {
        titleId: true,
        gameEditionId: true,
      }),
    ).resolves.toEqual([{ titleId: null, gameEditionId: edition.id }]);
    const duplicates = await checkCatalogueDuplicates(db, {
      canonical: { type: "GAME", title: childSource.candidate.title.title },
      candidate: childSource.candidate,
    });
    expect(duplicates.exact).toEqual([
      expect.objectContaining({ titleId: owner.id }),
    ]);
  });

  it("persists canonical taxonomy and franchise selections on draft save and submit", async () => {
    const { staff, service } = await setup();
    const source = handoff("MOVIE", externalId());
    const provenance = source.candidate.title.mappings[0]!;
    source.candidate.genres = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "genre", id: "28" },
          name: "Action",
          provenance,
        },
      ],
      provenance,
    );
    source.candidate.keywords = editorialField(
      ["Coming of Age"].map((name, index) => ({
        identity: {
          provider: "TMDB",
          entity: "keyword",
          id: String(100 + index),
        },
        name,
        provenance,
      })),
      provenance,
    );
    const franchise = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: externalId(),
      } as const,
      name: `Provider collection ${externalId()}`,
      provenance,
    };
    source.candidate.franchises = editorialField([franchise], provenance);
    const { draft } = await repository.create(staff, source, randomUUID());
    const saved = await service.save(
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          canonicalTaxonomy: {
            genreIds: ["genres:action"],
            keywordIds: ["keywords:coming-of-age"],
            keywordEvidence: [],
          },
          ...(source.candidate.title.overview.state === "known" && {
            overviewSelection: { source: "PROVIDER", operationId: null },
          }),
          changes: {
            ...draft.document.edits.changes,
            franchises: editorialField([franchise], provenance),
            title: {
              ...draft.document.edits.changes.title,
              isAnime: editorialField(false, provenance),
            },
          },
        },
      },
      randomUUID(),
    );
    const ready = await service.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(ready.review.errors).toEqual([]);
    const imported = await service.submit(
      { action: "submit", id: draft.id, revision: ready.draft.revision },
      randomUUID(),
    );
    const title = await db.title.findUniqueOrThrow({
      where: { id: imported.id },
      select: {
        publicationStatus: true,
        genres: { select: { genre: { select: { stableId: true } } } },
        keywords: {
          select: { keyword: { select: { stableId: true, group: true } } },
        },
        franchises: { select: { franchise: { select: { name: true } } } },
      },
    });
    expect(title).toEqual({
      publicationStatus: "DRAFT",
      genres: [{ genre: { stableId: "genres:action" } }],
      keywords: [
        { keyword: { stableId: "keywords:coming-of-age", group: "THEME" } },
      ],
      franchises: [{ franchise: { name: franchise.name } }],
    });
  });

  it("saves an explicitly chosen manual franchise and rejects concurrent normalized name duplicates", async () => {
    const { staff, service } = await setup();
    const suffix = externalId();
    const name = `Universe ${suffix}`;
    const variant = `UNIVERSE-${suffix}`;
    async function prepare(franchiseName: string) {
      const source = handoff("MOVIE", externalId());
      const { draft } = await repository.create(staff, source, randomUUID());
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 7,
          edits: {
            ...draft.document.edits,
            manualFranchises: [
              { name: franchiseName, type: "SHARED_UNIVERSE" },
            ],
            changes: {
              title: {
                isAnime: editorialField(
                  false,
                  source.candidate.title.mappings[0]!,
                ),
              },
            },
          },
        },
        randomUUID(),
      );
      expect(
        (await repository.get(staff, draft.id)).document.edits.manualFranchises,
      ).toEqual([{ name: franchiseName, type: "SHARED_UNIVERSE" }]);
      const ready = await service.review(
        { action: "review", id: draft.id, revision: saved.revision },
        randomUUID(),
      );
      expect(ready.review.ready).toBe(true);
      return { action: "submit", id: draft.id, revision: ready.draft.revision };
    }
    const requests = [await prepare(name), await prepare(variant)];
    const results = await Promise.allSettled(
      requests.map((input) => service.submit(input, randomUUID())),
    );
    const winner = results.find((result) => result.status === "fulfilled");
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "FRANCHISE_NAME_EXISTS" },
    });
    const matches = await searchCatalogueFranchises(db, name);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.type).toBe("SHARED_UNIVERSE");
    expect(await searchCatalogueFranchises(db, variant)).toEqual(matches);
    expect(
      await db.titleFranchise.findMany({
        where: { franchiseId: matches[0]!.id },
        select: { franchiseId: true, titleId: true },
      }),
    ).toEqual([{ franchiseId: matches[0]!.id, titleId: winner!.value.id }]);
    expect(
      await db.franchiseProviderMapping.count({
        where: { franchiseId: matches[0]!.id },
      }),
    ).toBe(0);
    await expect(prepare(name)).rejects.toMatchObject({
      code: "FRANCHISE_NAME_EXISTS",
    });
  });

  it("reserves hero, season and shared-person profiles without replacing an existing portrait", async () => {
    const title = await db.title.create({
      data: {
        title: "Artwork profile fixture",
        slug: randomUUID(),
        type: "SERIES",
        series: { create: {} },
      },
    });
    const season = await db.season.create({
      data: { seriesTitleId: title.id, seasonNumber: 1, name: "Season 1" },
    });
    const person = await db.person.create({
      data: { name: "Shared artwork fixture" },
    });
    const base = "https://image.tmdb.org/t/p/original/";
    await db.$transaction(async (tx) => {
      await reserveSelectedArtwork(tx, {
        titleId: title.id,
        purpose: "HERO_ART",
        sourceType: "BACKDROP",
        providerSourceUrl: base + "hero.jpg",
      });
      await reserveSelectedArtwork(tx, {
        seasonId: season.id,
        purpose: "POSTER",
        sourceType: "POSTER",
        providerSourceUrl: base + "season.jpg",
      });
      await reserveSelectedArtwork(tx, {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerSourceUrl: base + "portrait.jpg",
      });
      await reserveSelectedArtwork(tx, {
        personId: person.id,
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerSourceUrl: base + "different-portrait.jpg",
      });
    });
    const rows = await db.mediaAssetVersion.findMany({
      where: {
        asset: {
          OR: [
            { titleId: title.id },
            { seasonId: season.id },
            { personId: person.id },
          ],
        },
      },
      orderBy: { processingProfile: "asc" },
      select: { processingProfile: true, providerSourceUrl: true },
    });
    expect(rows).toEqual([
      { processingProfile: "hero", providerSourceUrl: base + "hero.jpg" },
      {
        processingProfile: "portrait",
        providerSourceUrl: base + "portrait.jpg",
      },
      { processingProfile: "poster", providerSourceUrl: base + "season.jpg" },
    ]);
  });

  it("rejects a provider identity that enters the catalogue after final review", async () => {
    const { staff, service } = await setup();
    const source = handoff("MOVIE", externalId());
    const provider = source.candidate.title.mappings[0]!;
    const { draft } = await repository.create(staff, source, randomUUID());
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 7,
        edits: {
          ...draft.document.edits,
          changes: { title: { isAnime: editorialField(false, provider) } },
        },
      },
      randomUUID(),
    );
    const checked = await service.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const identity = providerMappingKey(source.candidate.title.identity);
    const existing = await db.title.create({
      data: {
        type: "MOVIE",
        title: "Existing movie",
        slug: `existing-movie-${externalId()}-2020`,
        movie: { create: {} },
        providerMappings: { create: identity },
      },
    });
    await expect(
      service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORT_DUPLICATE" });
    expect(
      await db.titleProviderMapping.findUnique({
        where: { provider_providerId: identity },
      }),
    ).toMatchObject({ titleId: existing.id });
    expect(
      await db.editorialImportDraft.findUnique({ where: { id: draft.id } }),
    ).toMatchObject({ importedTitleId: null });
  });

  it("rolls back an ambiguous franchise and retries after an explicit resolution", async () => {
    const { staff, service } = await setup();
    const source = handoff("MOVIE", externalId());
    const provider = source.candidate.title.mappings[0]!;
    const franchise = await db.franchise.create({
      data: { name: `Unmapped franchise ${externalId()}` },
    });
    const group = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: externalId(),
      } as const,
      name: franchise.name,
      provenance: provider,
    };
    source.candidate.franchises = editorialField([group], provider);
    const { draft } = await repository.create(staff, source, randomUUID());
    const edits = {
      ...draft.document.edits,
      changes: {
        ...draft.document.edits.changes,
        title: { isAnime: editorialField(false, provider) },
        franchises: editorialField([group], provider),
      },
    };
    const saved = await repository.save(
      staff,
      { id: draft.id, revision: draft.revision, currentStep: 7, edits },
      randomUUID(),
    );
    const checked = await service.review(
      { action: "review", id: draft.id, revision: saved.revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const fixtureTitle = checked.draft.document.edits.canonical.title;
    await expect(
      service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORT_RELATION_CONFLICT" });
    expect(
      await db.title.findFirst({ where: { title: fixtureTitle } }),
    ).toBeNull();
    expect(
      await db.catalogueImportOperation.count({
        where: {
          provider: source.candidate.title.identity.provider,
          providerEntity: source.candidate.title.identity.entity,
          providerExternalId: source.candidate.title.identity.id,
        },
      }),
    ).toBe(0);
    expect(
      await db.adminAuditEvent.count({
        where: {
          action: "catalogue.import.submission_failed",
          targetId: draft.id,
        },
      }),
    ).toBe(1);
    expect(
      await db.titleProviderMapping.findUnique({
        where: {
          provider_providerId: providerMappingKey(
            source.candidate.title.identity,
          ),
        },
      }),
    ).toBeNull();
    expect(
      await db.editorialImportDraft.findUnique({ where: { id: draft.id } }),
    ).toMatchObject({
      importedTitleId: null,
      revision: checked.draft.revision,
    });
    const resolved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: checked.draft.revision,
        currentStep: 7,
        edits: {
          ...edits,
          catalogueFranchises: [{ id: franchise.id, name: franchise.name }],
          changes: {
            ...edits.changes,
            franchises: editorialField([], provider),
          },
        },
      },
      randomUUID(),
    );
    const ready = await service.review(
      { action: "review", id: draft.id, revision: resolved.revision },
      randomUUID(),
    );
    expect(ready.review.errors).toEqual([]);
    const result = await service.submit(
      { action: "submit", id: draft.id, revision: ready.draft.revision },
      randomUUID(),
    );
    expect(result.title).toBe(fixtureTitle);
    expect(
      await db.titleFranchise.findMany({ where: { titleId: result.id } }),
    ).toMatchObject([{ franchiseId: franchise.id }]);
  });

  it("writes the approved movie graph exactly once and protects existing people", async () => {
    const work: (() => Promise<void>)[] = [];
    const { staff, service } = await setup((callback) => work.push(callback));
    const directorId = externalId(),
      actorId = externalId(),
      unfeaturedId = externalId();
    const existing = await db.person.create({
      data: {
        name: "Existing director",
        biography: "Protected canonical biography.",
        mappings: {
          create: { provider: "TMDB", providerPersonId: directorId },
        },
      },
    });
    const otherTitle = await db.title.create({
      data: {
        title: "Shared director fixture",
        slug: `shared-director-${externalId()}`,
        type: "MOVIE",
        credits: {
          create: { personId: existing.id, type: "CREW", job: "Director" },
        },
      },
    });
    const source = contributorHandoff(
      "MOVIE",
      [
        { id: directorId, job: "Director" },
        { id: actorId, job: null, type: "CAST", order: 3, character: "Hero" },
        { id: actorId, job: null, type: "CAST", order: 4, character: "Double" },
        { id: actorId, job: "Writer" },
        { id: unfeaturedId, job: "Sound" },
      ],
      externalId(),
    );
    const provider = source.candidate.title.mappings[0]!;
    const actor = source.candidate.people[1]!;
    actor.birthday = editorialField("1985-06-23", actor.provenance);
    actor.placeOfBirth = editorialField(
      "London, United Kingdom",
      actor.provenance,
    );
    source.candidate.title.overview = editorialField(
      "Original, unselected provider overview.",
      provider,
    );
    source.candidate.people[2]!.biography = editorialField(
      "Unaccepted provider biography.",
      source.candidate.people[2]!.provenance,
    );
    const portrait = (index: number): MediaCandidate => {
      const person = source.candidate.people[index]!;
      return {
        owner: { kind: "PERSON", identity: person.identity },
        purpose: "PERSON_IMAGE",
        sourceType: "PROFILE",
        providerAssetId: `/${person.identity.id}.jpg`,
        sourceUrl: `https://image.tmdb.org/t/p/original/${person.identity.id}.jpg`,
        width: 640,
        height: 960,
        languageCode: null,
        provenance: person.provenance,
      };
    };
    for (const index of [1, 2]) {
      const person = source.candidate.people[index]!;
      person.media = editorialField([portrait(index)], person.provenance);
    }
    const franchise = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: externalId(),
      } as const,
      name: `Film series ${source.candidate.title.identity.id}`,
      type: "SERIES" as const,
      provenance: provider,
    };
    source.candidate.franchises = editorialField([franchise], provider);
    const image = (id: string): MediaCandidate => ({
      owner: { kind: "TITLE", identity: source.candidate.title.identity },
      purpose: "POSTER",
      sourceType: "POSTER",
      providerAssetId: `/${id}.jpg`,
      sourceUrl: `https://image.tmdb.org/t/p/original/${id}.jpg`,
      width: 800,
      height: 1200,
      languageCode: "en",
      provenance: provider,
    });
    const selectedPoster = image("selected");
    source.candidate.title.media = editorialField(
      [selectedPoster, image("unselected")],
      provider,
    );
    const watchProvider = await db.watchProvider.upsert({
      where: { provider_providerId: { provider: "TMDB", providerId: "8" } },
      update: {},
      create: { name: "Netflix", provider: "TMDB", providerId: "8" },
    });
    const genre = await db.genre.findFirstOrThrow({
      where: { stableId: "genres:drama" },
    });
    const keyword = await db.keyword.findFirstOrThrow({
      where: {
        status: "ACTIVE",
        mediaTypes: { has: "MOVIE" },
        requiresAnimeEvidence: false,
      },
      select: { stableId: true, id: true },
    });
    const { draft } = await repository.create(staff, source, randomUUID());
    const title = `Reviewed Movie ${externalId()}`;
    const edits = {
      ...draft.document.edits,
      canonical: { ...draft.document.edits.canonical, title },
      overviewSelection: { source: "CUSTOM" as const, operationId: null },
      featuredCast: [source.candidate.people[1]!.identity],
      featuredCrew: [source.candidate.people[0]!.identity],
      selectedMedia: [
        { key: mediaCandidateKey(selectedPoster), purpose: "POSTER" as const },
        {
          key: mediaCandidateKey(portrait(2)),
          purpose: "PERSON_IMAGE" as const,
        },
      ],
      customVideos: [
        {
          platform: "YouTube" as const,
          externalKey: "abcdefghijk",
          label: "Reviewed trailer",
          type: "TRAILER" as const,
        },
      ],
      selectedVideos: ["YouTube:abcdefghijk"],
      primaryVideoKey: "YouTube:abcdefghijk",
      manualWatchProviders: [
        {
          watchProviderId: watchProvider.id,
          regionCode: "IN",
          accessType: "SUBSCRIPTION" as const,
          watchUrl: "https://www.netflix.com/title/81000000",
        },
      ],
      changes: {
        ...draft.document.edits.changes,
        title: {
          isAnime: editorialField(false, provider),
          overview: editorialField("Approved editorial overview.", provider),
        },
        franchises: editorialField([franchise], provider),
      },
      canonicalTaxonomy: {
        ...draft.document.edits.canonicalTaxonomy,
        genreIds: [genre.stableId!],
        keywordIds: [keyword.stableId!],
        keywordEvidence: [],
      },
    };
    const withBio = editPersonBiography(
      edits as typeof draft.document.edits,
      {
        ...actor,
        name: "Corrected actor name",
        birthday: editorialField("1986-07-24", actor.provenance),
        placeOfBirth: editorialField(
          "Manchester, United Kingdom",
          actor.provenance,
        ),
      },
      "Approved new actor biography.",
    );
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: withBio,
      },
      randomUUID(),
    );
    const { revision } = await repository.biography(
      staff,
      {
        id: draft.id,
        revision: saved.revision,
        identity: actor.identity,
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    const checked = await service.review(
      { action: "review", id: draft.id, revision },
      randomUUID(),
    );
    expect(checked.review.errors).toEqual([]);
    const intent = {
      action: "submit",
      id: draft.id,
      revision: checked.draft.revision,
    };
    expect((await repository.list(staff)).map(({ id }) => id)).toContain(
      draft.id,
    );
    const other = await setup();
    await expect(
      other.service.submit(intent, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.submit(
        { ...intent, revision: intent.revision - 1 },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await db.person.update({
      where: { id: existing.id },
      data: { biography: null },
    });
    await expect(service.submit(intent, randomUUID())).rejects.toMatchObject({
      code: "NOT_READY",
    });
    await db.person.update({
      where: { id: existing.id },
      data: { biography: existing.biography },
    });
    expect(work).toHaveLength(0);
    const [first, second] = await Promise.all([
      service.submit(intent, randomUUID()),
      service.submit(intent, randomUUID()),
    ]);
    expect(second).toEqual(first);
    expect(work).toHaveLength(1);
    const selected = await db.mediaAssetVersion.findMany({
      where: {
        asset: {
          OR: [
            { titleId: first.id },
            { person: { credits: { some: { titleId: first.id } } } },
          ],
        },
      },
      select: { id: true },
    });
    expect(selected).toHaveLength(2);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a".repeat(32));
    vi.stubEnv("CLOUDFLARE_QUEUES_API_TOKEN", "fixture-queue-token-not-real");
    vi.stubEnv("AI_ENRICHMENT_QUEUE_ID", "b".repeat(32));
    vi.stubEnv("CATALOGUE_MEDIA_QUEUE_ID", "c".repeat(32));
    vi.stubEnv("MEDIA_PROCESSING_ENABLED", "true");
    const publisher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ success: false }));
    vi.stubGlobal("fetch", publisher);
    try {
      await work[0]!();
      expect(publisher).toHaveBeenCalledOnce();
      const [, init] = publisher.mock.calls[0]!;
      if (typeof init?.body !== "string")
        throw new Error("Expected JSON request body.");
      expect(JSON.parse(init.body) as unknown).toEqual({
        messages: expect.arrayContaining(
          selected.map(({ id }) => ({
            body: { version: 1, operationId: id },
            content_type: "json",
          })),
        ) as unknown,
      });
      expect(
        await db.mediaAssetVersion.count({
          where: {
            id: { in: selected.map(({ id }) => id) },
            dispatchAfter: { not: null },
          },
        }),
      ).toBe(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
    expect((await repository.list(staff)).map(({ id }) => id)).not.toContain(
      draft.id,
    );
    expect((await repository.get(staff, draft.id)).importedTitle).toEqual(
      first,
    );
    const persisted = await db.title.findUniqueOrThrow({
      where: { id: first.id },
      include: {
        movie: true,
        series: true,
        game: true,
        genres: true,
        keywords: true,
        franchises: { include: { franchise: true } },
        credits: { include: { person: true } },
        importOperations: true,
      },
    });
    expect(persisted).toMatchObject({
      title,
      overview: "Approved editorial overview.",
      type: "MOVIE",
      publicationStatus: "DRAFT",
      reviewStatus: "APPROVED",
      primaryReleaseDate: null,
      partialReleaseDate: { precision: "YEAR", year: 2020 },
      movie: { status: "UNKNOWN" },
      series: null,
      game: null,
      genres: [{ genreId: genre.id }],
      keywords: [{ keywordId: keyword.id }],
      franchises: [{ franchise: { name: franchise.name, type: "SERIES" } }],
      importOperations: [{ status: "SUCCEEDED", attemptCount: 1 }],
    });
    expect(persisted.credits).toHaveLength(3);
    expect(
      persisted.credits.find((credit) => credit.job === "Director"),
    ).toMatchObject({
      type: "CREW",
      job: "Director",
      personId: existing.id,
      featuredOrder: 0,
      person: { biography: existing.biography },
    });
    expect(
      persisted.credits.find((credit) => credit.characterName === "Hero"),
    ).toMatchObject({
      type: "CAST",
      characterName: "Hero",
      displayOrder: 3,
      featuredOrder: 0,
      person: {
        biography: "Approved new actor biography.",
        name: "Corrected actor name",
        birthday: new Date("1986-07-24"),
        placeOfBirth: "Manchester, United Kingdom",
      },
    });
    expect(
      persisted.credits.find((credit) => credit.characterName === "Double"),
    ).toMatchObject({
      type: "CAST",
      displayOrder: 4,
      featuredOrder: null,
    });
    expect(
      persisted.credits.some(
        (credit) => credit.job === "Sound" || credit.job === "Writer",
      ),
    ).toBe(false);
    expect(
      await db.personProviderMapping.findUnique({
        where: {
          provider_providerPersonId: {
            provider: "TMDB",
            providerPersonId: unfeaturedId,
          },
        },
      }),
    ).toBeNull();
    expect(
      await db.mediaAsset.findMany({
        where: {
          providerAssetId: {
            in: [portrait(1).providerAssetId!, portrait(2).providerAssetId!],
          },
        },
        select: {
          providerAssetId: true,
          versions: { select: { processingProfile: true } },
        },
      }),
    ).toEqual([
      {
        providerAssetId: portrait(1).providerAssetId,
        versions: [{ processingProfile: "portrait" }],
      },
    ]);
    expect(
      (await repository.get(staff, draft.id)).document.source.people.map(
        ({ identity }) => identity.id,
      ),
    ).toContain(unfeaturedId);
    expect(
      await db.mediaAsset.findMany({
        where: { titleId: first.id },
        include: { versions: true },
      }),
    ).toMatchObject([
      {
        purpose: "POSTER",
        providerAssetId: selectedPoster.providerAssetId,
        versions: [
          {
            status: "PENDING",
            processingProfile: "poster",
            selectionRevision: 0,
            dispatchAfter: expect.any(Date) as Date,
          },
        ],
      },
    ]);
    expect(
      await db.videoAsset.findMany({ where: { titleId: first.id } }),
    ).toMatchObject([
      { name: "Reviewed trailer", selected: true, isPrimary: true },
    ]);
    expect(
      await db.titleWatchProvider.findMany({ where: { titleId: first.id } }),
    ).toMatchObject([
      {
        watchProviderId: watchProvider.id,
        regionCode: "IN",
        watchUrl: "https://www.netflix.com/title/81000000",
      },
    ]);
    expect((await service.get(draft.id, randomUUID())).importedTitle).toEqual(
      first,
    );
    const mediaStatus = await service.mediaStatus(draft.id, randomUUID());
    expect(mediaStatus.posterReady).toBe(false);
    expect(
      mediaStatus.items.find(({ purpose }) => purpose === "POSTER"),
    ).toMatchObject({
      state: "QUEUED",
      canRetry: false,
    });
    const artwork = await db.mediaAssetVersion.findFirstOrThrow({
      where: { asset: { titleId: first.id, purpose: "POSTER" } },
    });
    await db.mediaAssetVersion.update({
      where: { id: artwork.id },
      data: {
        dispatchAfter: null,
        status: "FAILED",
        failureStage: "storage",
        failureMessage: "UPLOAD_FAILED",
        failureRetryable: true,
      },
    });
    await expect(
      other.service.retryMedia(draft.id, artwork.id, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const retry = await service.retryMedia(draft.id, artwork.id, randomUUID());
    expect(
      retry.items.find(({ operationId }) => operationId === artwork.id),
    ).toMatchObject({ state: "QUEUED" });
    await expect(
      service.retryMedia(draft.id, artwork.id, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_RETRY_UNAVAILABLE" });
    expect(
      await db.adminAuditEvent.count({
        where: { action: "catalogue.media.retry", targetId: artwork.id },
      }),
    ).toBe(1);
    const replacement = {
      action: "replaceMedia",
      id: draft.id,
      key: mediaCandidateKey(image("unselected")),
      purpose: "POSTER",
      assetId: artwork.mediaAssetId,
      revision: 0,
      selectionId: artwork.id,
    };
    await expect(
      other.service.replaceMedia(replacement, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.replaceMedia({ ...replacement, revision: 1 }, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
    const changed = await service.replaceMedia(replacement, randomUUID());
    const replacementPoster = changed.items.find(
      ({ purpose }) => purpose === "POSTER",
    );
    expect(replacementPoster).toMatchObject({
      state: "QUEUED",
      selectedPreviewUrl: expect.stringContaining("unselected.jpg") as string,
    });
    expect(replacementPoster?.operationId).not.toBe(artwork.id);
    expect(
      await db.mediaAssetVersion.findUniqueOrThrow({
        where: { id: artwork.id },
      }),
    ).toMatchObject({ selectionRevision: null, dispatchAfter: null });
    await expect(
      service.replaceMedia(replacement, randomUUID()),
    ).rejects.toMatchObject({ code: "MEDIA_SELECTION_CONFLICT" });
    await expect(
      other.service.rollbackMedia(
        {
          action: "rollbackMedia",
          id: draft.id,
          assetId: artwork.mediaAssetId,
          versionId: artwork.id,
          currentVersionId: artwork.id,
          revision: 0,
          confirmed: true,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.save(
        {
          id: draft.id,
          revision: intent.revision + 1,
          currentStep: 7,
          edits: saved.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "IMPORTED" });

    const results = await searchCatalogueEntities(
      db,
      staff,
      first.id,
      "person",
      unfeaturedId,
    );
    const imported = results.find(({ id }) => id.startsWith("imported:"));
    expect(imported).toMatchObject({ name: `Person ${unfeaturedId}` });
    const current = await readCatalogueEditor(db, staff, first.id);
    const credits = current.credits
      .filter(({ personId }) => personId !== existing.id)
      .map(({ personName: _name, ...credit }) => credit);
    const sound = {
      type: "CREW",
      characterName: null,
      job: "Sound",
      department: "Sound",
      displayOrder: null,
      featuredOrder: 0,
    };
    const save = (personId: string) => ({
      action: "save",
      revision: current.revision,
      changes: { credits: [...credits, { ...sound, personId }] },
    });
    await expect(
      mutateCatalogueTitle(
        db,
        staff,
        first.id,
        save("imported:999999"),
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_EDIT" });
    const updated = await mutateCatalogueTitle(
      db,
      staff,
      first.id,
      save(imported!.id),
      randomUUID(),
    );
    const added = updated.credits.find(({ job }) => job === "Sound");
    expect(
      updated.people.find(({ id }) => id === added?.personId)?.portraitUrl,
    ).toBe(`https://image.tmdb.org/t/p/w185/${unfeaturedId}.jpg`);
    expect(added).toMatchObject({
      type: "CREW",
      department: "Sound",
      featuredOrder: 0,
    });
    expect(
      await db.person.findUniqueOrThrow({ where: { id: added!.personId } }),
    ).toMatchObject({ biography: null });
    expect(
      await db.mediaAsset.count({ where: { personId: added!.personId } }),
    ).toBe(0);
    const processMissing = (actor: typeof staff) =>
      executeCatalogueMediaAction(
        db,
        actor,
        first.id,
        { action: "processMissingArtwork" },
        randomUUID(),
      );
    expect(await processMissing(staff)).toMatchObject({
      queuedMissingArtwork: 0,
    });
    const admin = staffFixture(staff.userId, ["ADMIN"]);
    const attempts = await Promise.all([
      processMissing(admin),
      processMissing(admin),
    ]);
    expect(attempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ queuedMissingArtwork: 1 }),
        expect.objectContaining({ queuedMissingArtwork: 0 }),
      ]),
    );
    expect(
      await db.mediaAsset.findFirst({
        where: { personId: added!.personId },
        include: { versions: true },
      }),
    ).toMatchObject({
      providerSourceUrl: portrait(2).sourceUrl,
      versions: [
        {
          status: "PENDING",
          processingProfile: "portrait",
          dispatchAfter: expect.any(Date) as Date,
        },
      ],
    });
    expect(
      await db.credit.count({
        where: { titleId: first.id, personId: existing.id },
      }),
    ).toBe(0);
    expect(
      await db.credit.count({
        where: { titleId: otherTitle.id, personId: existing.id },
      }),
    ).toBe(1);
    expect(
      await db.person.findUniqueOrThrow({ where: { id: existing.id } }),
    ).toMatchObject({ biography: existing.biography });
    await mutateCatalogueTitle(
      db,
      staffFixture(staff.userId, ["ADMIN"]),
      first.id,
      {
        action: "delete",
        confirmed: true,
        revision: updated.revision,
      },
      randomUUID(),
    );
    expect(
      await repository.active(staff, source.candidate.title.identity),
    ).toBeNull();
    expect((await repository.get(staff, draft.id)).importedTitle).toMatchObject(
      { id: first.id, deleted: true },
    );
  });

  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "submits a standalone %s with the matching metadata model",
    async (type) => {
      const { staff, service } = await setup();
      const source =
        type === "SERIES"
          ? contributorHandoff(
              type,
              [
                { id: externalId(), job: "Creator", type: "CREATOR" },
                { id: externalId(), job: "Writer" },
                { id: externalId(), job: null, type: "CAST" },
              ],
              externalId(),
            )
          : contributorHandoff(
              type,
              [{ id: externalId(), job: "Director" }],
              externalId(),
            );
      const provider = source.candidate.title.mappings[0]!;
      const providerOverview = "A small town follows a long-running mystery.";
      if (type === "MOVIE")
        source.candidate.title.certifications = editorialField(
          [
            {
              certification: "R",
              system: "MPA",
              country: "US",
              provenance: provider,
            },
          ],
          provider,
        );
      if (type === "MOVIE")
        source.candidate.title.overview = editorialField(
          "Provider text that the editor explicitly cleared.",
          provider,
        );
      if (type === "SERIES")
        source.candidate.title.overview = editorialField(
          providerOverview,
          provider,
        );
      const featuredCrew =
        type === "SERIES" ? source.candidate.people.slice(0, 2).reverse() : [];
      for (const person of featuredCrew)
        person.biography = editorialField(
          "An approved series contributor biography.",
          person.provenance,
        );
      if (type === "SERIES")
        source.candidate.seasons = editorialField(
          [
            {
              identity: {
                provider: "TMDB",
                entity: "season",
                id: externalId(),
              },
              seriesIdentity: source.candidate.title.identity,
              seasonNumber: 1,
              name: "Season 1",
              airDate: editorialField("2020-01-02", provider),
              episodeCount: editorialField(8, provider),
              media: { state: "missing", reason: "NOT_PROVIDED" },
              provenance: provider,
            },
          ],
          provider,
        );
      if ("game" in source.candidate) {
        const platform = {
          provider: "IGDB",
          entity: "platform",
          id: externalId(),
        } as const;
        const releaseEvent = {
          providerRecordId: externalId(),
          platformIdentity: platform,
          date: editorialField(
            { precision: "DAY" as const, date: "2020-02-01" },
            provider,
          ),
          sourceTimestamp: null,
          sourceDateFormat: "YYYYMMDD",
          sourceComponents: { year: 2020, month: 2, day: 1 },
          sourceLabel: "Feb 1, 2020",
          region: "Worldwide",
          status: "Released",
          provenance: provider,
        };
        source.candidate.game.releaseEvents = editorialField(
          [releaseEvent],
          provider,
        );
        source.candidate.game.platforms = editorialField(
          [
            {
              identity: platform,
              name: editorialField("PC", provider),
              abbreviation: editorialField("PC", provider),
              releases: [releaseEvent],
              provenance: provider,
            },
          ],
          provider,
        );
        const relation = await db.title.create({
          data: {
            title: `Related ${externalId()}`,
            slug: `related-${externalId()}-2020`,
            type: "GAME",
            game: { create: {} },
            providerMappings: {
              create: providerMappingKey({
                provider: "IGDB",
                entity: "game",
                id: externalId(),
              }),
            },
          },
          include: { providerMappings: true },
        });
        source.candidate.game.relationships = editorialField(
          [
            {
              sourceIdentity: source.candidate.title.identity,
              targetIdentity: {
                provider: "IGDB",
                entity: "game",
                id: relation.providerMappings[0]!.providerId.slice(5),
              },
              type: "SEQUEL",
              sourceField: "test",
              relatedName: editorialField(relation.title, provider),
              provenance: provider,
            },
            {
              sourceIdentity: source.candidate.title.identity,
              targetIdentity: {
                provider: "IGDB",
                entity: "game",
                id: externalId(),
              },
              type: "DLC",
              sourceField: "test",
              relatedName: editorialField("Missing", provider),
              provenance: provider,
            },
          ],
          provider,
        );
      }
      const { draft } = await repository.create(staff, source, randomUUID());
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 7,
          edits: {
            ...draft.document.edits,
            featuredCast: [],
            featuredCrew: featuredCrew.map(({ identity }) => identity),
            ...(type === "SERIES"
              ? { overviewSelection: { source: "PROVIDER", operationId: null } }
              : type === "MOVIE"
                ? { overviewSelection: { source: "CUSTOM", operationId: null } }
                : {}),
            ...(type === "GAME"
              ? {
                  canonicalTaxonomy: {
                    genreIds: ["genres:adventure"],
                    keywordIds: ["keywords:crafting"],
                    keywordEvidence: [],
                  },
                }
              : {}),
            changes: {
              ...draft.document.edits.changes,
              ...("game" in source.candidate
                ? {
                    game: {
                      platforms: editorialField(
                        values(source.candidate.game.platforms).map(
                          (platform) => ({
                            ...platform,
                            releases: platform.releases.map((event) => ({
                              ...event,
                              date: editorialField(
                                {
                                  precision: "DAY" as const,
                                  date: "2020-03-01",
                                },
                                provider,
                              ),
                            })),
                          }),
                        ),
                        provider,
                      ),
                    },
                  }
                : {}),
              title: {
                isAnime: editorialField(false, provider),
                ...(type === "MOVIE"
                  ? {
                      overview: missing,
                      ageRatingOverride: { bucket: "7+" as const },
                    }
                  : {}),
                ...(type === "SERIES"
                  ? { overview: editorialField(providerOverview, provider) }
                  : {}),
              },
            },
          },
        },
        randomUUID(),
      );
      let revision = saved.revision;
      for (const { identity } of featuredCrew) {
        revision = (
          await repository.biography(
            staff,
            {
              id: draft.id,
              revision,
              identity,
              decision: "ACCEPTED",
            },
            randomUUID(),
          )
        ).revision;
      }
      await expect(
        service.submit(
          { action: "submit", id: draft.id, revision },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "NOT_READY" });
      const checked = await service.review(
        { action: "review", id: draft.id, revision },
        randomUUID(),
      );
      expect(checked.review.errors).toEqual([]);
      const result = await service.submit(
        { action: "submit", id: draft.id, revision: checked.draft.revision },
        randomUUID(),
      );
      const record = await db.title.findUniqueOrThrow({
        where: { id: result.id },
        include: {
          movie: true,
          series: true,
          game: true,
          seasons: true,
          gamePlatforms: true,
          outgoingRelations: true,
          franchises: true,
          credits: true,
          genres: { include: { genre: true } },
          keywords: { include: { keyword: true } },
        },
      });
      expect(record).toMatchObject({
        type,
        overview: type === "SERIES" ? providerOverview : null,
        franchises: [],
        ageRatingSource: type === "MOVIE" ? "MANUAL" : "AUTOMATIC",
      });
      expect(record).not.toHaveProperty("providerCertifications");
      if (type === "MOVIE") {
        expect(record).toMatchObject({
          normalizedAgeRating: "7+",
          effectiveCertification: null,
          effectiveCertificationCountry: null,
          effectiveCertificationSystem: null,
        });
        const audit = await db.adminAuditEvent.findFirstOrThrow({
          where: { action: "catalogue.draft.saved", targetId: draft.id },
        });
        expect(audit.changes).toMatchObject({
          ageRatingOverride: {
            source: "MANUAL",
            after: "7+",
            hasReason: false,
            hasEvidence: false,
          },
        });
      }
      expect(Boolean(record.movie)).toBe(type === "MOVIE");
      expect(Boolean(record.series)).toBe(type === "SERIES");
      expect(Boolean(record.game)).toBe(type === "GAME");
      expect(record.seasons).toHaveLength(type === "SERIES" ? 1 : 0);
      expect(record.credits).toHaveLength(type === "SERIES" ? 2 : 0);
      if (type === "SERIES")
        expect(
          record.credits.find(({ type }) => type === "CREATOR"),
        ).toMatchObject({
          type: "CREATOR",
          job: "Creator",
          featuredOrder: 1,
        });
      if (type === "SERIES")
        expect(
          record.credits.find(({ job }) => job === "Writer")?.featuredOrder,
        ).toBe(0);
      for (const person of source.candidate.people.filter(
        (person) => !featuredCrew.includes(person),
      ))
        expect(
          await db.personProviderMapping.findUnique({
            where: {
              provider_providerPersonId: {
                provider: person.identity.provider,
                providerPersonId: person.identity.id,
              },
            },
          }),
        ).toBeNull();
      if (type === "GAME") {
        expect(record.gamePlatforms[0]?.releaseDate?.toISOString()).toBe(
          "2020-03-01T00:00:00.000Z",
        );
        expect(record.genres.map(({ genre }) => genre.stableId)).toEqual([
          "genres:adventure",
        ]);
        expect(record.keywords.map(({ keyword }) => keyword.stableId)).toEqual([
          "keywords:crafting",
        ]);
      }
      expect(record.gamePlatforms).toHaveLength(type === "GAME" ? 1 : 0);
      expect(record.outgoingRelations).toHaveLength(type === "GAME" ? 1 : 0);
    },
  );
});

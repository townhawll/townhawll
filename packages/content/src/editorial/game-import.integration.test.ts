import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providerMappingKey } from "@townhawll/integrations/identity";
import { staffFixture } from "../fixtures.ts";
import { createGameChildAdmin } from "../game-child-admin.ts";
import type { GameChildInput } from "../game-child-contracts.ts";
import { handoff } from "./fixtures.ts";
import { editorialField, initialEditorialDocument } from "./document.ts";
import { createEditorialRepository } from "./repository.ts";
import {
  gameImportSuggestion,
  canonicalGameClassificationReady,
} from "./game-import-classification.ts";
import type { GameType } from "@townhawll/db/runtime-client";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local PostgreSQL test database.");
}
const providerId = () => String(randomInt(100000000, 2000000000));
function game(type: GameType, parents: string[] = []) {
  const source = handoff("GAME", providerId());
  const { candidate } = source;
  if (!("game" in candidate) || candidate.title.type !== "GAME")
    throw new Error("Game fixture required.");
  candidate.title.metadata.gameType = type;
  const provenance = candidate.title.mappings[0]!;
  candidate.game.relationships = editorialField(
    parents.map((id) => ({
      type: "RELATED",
      sourceField: "parent_game",
      sourceIdentity: candidate.title.identity,
      targetIdentity: { provider: "IGDB", entity: "game", id },
      relatedName: editorialField("Provider parent", provenance),
      provenance,
    })),
    provenance,
  );
  return source;
}

it.each([
  ["MAIN_GAME", ["TITLE"], true],
  ["REMAKE", ["TITLE"], true],
  ["STANDALONE_EXPANSION", ["TITLE"], true],
  ["EXPANSION", ["TITLE", "GAME_ADD_ON"], false],
  ["REMASTER", ["GAME_VERSION", "TITLE"], false],
  ["EDITION", ["GAME_EDITION"], false],
  ["DLC", ["GAME_ADD_ON"], false],
  ["BUNDLE", [], false],
] as const)("suggests a destination for %s", (type, choices, ready) => {
  const document = initialEditorialDocument(game(type));
  expect(gameImportSuggestion(document)).toMatchObject({
    choices,
    supported: type !== "BUNDLE",
  });
  expect(canonicalGameClassificationReady(document)).toBe(ready);
});

it.each([
  ["Online", "MAIN_GAME", "Main Game", "CLASSIFIED", "TITLE"],
  ["Enhanced", "OTHER", "Enhanced", "CLASSIFIED", "GAME_VERSION"],
  ["Deluxe", "EDITION", "Edition", "CLASSIFIED", "GAME_EDITION"],
  [
    "Premium Edition & Whale Shark Card Bundle",
    "MAIN_GAME",
    "Main Game",
    "NEEDS_REVIEW",
    "TITLE",
  ],
  ["Shark Cash Card", "MAIN_GAME", "Main Game", "NEEDS_REVIEW", "TITLE"],
  ["Community multiplayer", "OTHER", "Mod", "UNSUPPORTED", null],
] as const)(
  "routes %s using provider evidence",
  (name, type, label, state, preferredDestination) => {
    const source = game(type);
    const candidate = source.candidate;
    if (!("game" in candidate)) throw new Error("Game fixture required.");
    candidate.title.title = name;
    candidate.game.sourceGameType = editorialField(
      label,
      candidate.title.mappings[0]!,
    );
    const document = initialEditorialDocument(source);
    expect(gameImportSuggestion(document)).toMatchObject({
      state,
      preferredDestination,
    });
    expect(canonicalGameClassificationReady(document)).toBe(
      state === "CLASSIFIED" && preferredDestination === "TITLE",
    );
  },
);

let db: typeof import("@townhawll/db").db;
async function fixture() {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test` },
  });
  const staff = staffFixture(user.id, ["ADMIN"]);
  const repository = createEditorialRepository(db);
  const admin = createGameChildAdmin(db);
  async function parent() {
    const externalId = providerId();
    const row = await db.title.create({
      data: {
        type: "GAME",
        title: "Parent fixture",
        slug: randomUUID(),
        publicationStatus: "PUBLISHED",
        reviewStatus: "APPROVED",
        game: { create: { gameType: "MAIN_GAME" } },
        providerMappings: {
          create: providerMappingKey({
            provider: "IGDB",
            entity: "game",
            id: externalId,
          }),
        },
      },
    });
    return { ...row, externalId };
  }
  return { staff, repository, admin, parent };
}

describe.skipIf(!enabled)(
  "game destination import and editorial persistence",
  () => {
    beforeAll(async () => {
      ({ db } = await import("@townhawll/db"));
      await db.$connect();
    });
    afterAll(async () => {
      await db?.$disconnect();
    });

    it.each([
      [
        "REMASTER",
        { destination: "GAME_VERSION", name: "Enhanced", kind: "REMASTER" },
      ],
      ["EDITION", { destination: "GAME_EDITION", name: "Deluxe" }],
      ["DLC", { destination: "GAME_ADD_ON", name: "Bonus", kind: "DLC" }],
    ] as const satisfies readonly [GameType, GameChildInput][])(
      "imports %s once through a reviewed draft and claims the provider identity",
      async (type, classification) => {
        const { staff, repository, admin, parent } = await fixture();
        const base = await parent();
        const source = game(type, [base.externalId]);
        const { draft } = await repository.create(staff, source, randomUUID());
        const saved = await repository.gameImport.classify(
          staff,
          {
            id: draft.id,
            revision: draft.revision,
            classification,
            reason: "Reviewed the provider evidence.",
          },
          randomUUID(),
        );
        expect(saved).toMatchObject({
          destination: classification.destination,
          parentTitleId: base.id,
        });
        await expect(
          repository.gameImport.review(staff, draft, randomUUID()),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        const ready = await repository.gameImport.review(
          staff,
          saved,
          randomUUID(),
        );
        const [first, second] = await Promise.all([
          repository.gameImport.submit(staff, ready, randomUUID()),
          repository.gameImport.submit(staff, ready, randomUUID()),
        ]);
        expect(first).toEqual(second);
        expect(
          await repository.draftPage(staff, draft.id, false),
        ).toMatchObject({
          draft: null,
          plan: { result: first },
        });
        const row = await admin.get(staff, base.id, {
          id: first.id,
          destination: first.destination,
        });
        expect(row).toMatchObject({
          name: classification.name,
          publicationStatus: "DRAFT",
          releaseDate: null,
          editorialImport: { id: draft.id },
          providerMappings: [
            expect.objectContaining(
              providerMappingKey(source.candidate.title.identity),
            ),
          ],
        });
        expect(row?.importOperations).toHaveLength(1);
        expect(
          await db.adminAuditEvent.count({
            where: { targetId: draft.id, action: "catalogue.draft.imported" },
          }),
        ).toBe(1);
      },
    );

    it("requires explicit resolution for missing and ambiguous parents", async () => {
      const { staff, repository, parent } = await fixture();
      const [a, b] = await Promise.all([parent(), parent()]);
      for (const [parents, status] of [
        [[], "MISSING"],
        [[a.externalId, b.externalId], "AMBIGUOUS"],
      ] as const) {
        const { draft } = await repository.create(
          staff,
          game("EDITION", [...parents]),
          randomUUID(),
        );
        expect(
          (await repository.gameImport.plan(staff, draft.id)).parent.status,
        ).toBe(status);
        const input = {
          id: draft.id,
          revision: draft.revision,
          classification: { destination: "GAME_EDITION", name: "Deluxe" },
        } as const;
        await expect(
          repository.gameImport.classify(staff, input, randomUUID()),
        ).rejects.toMatchObject({ code: "GAME_PARENT_REQUIRED" });
        await expect(
          repository.gameImport.classify(
            staff,
            {
              ...input,
              classification: { ...input.classification, parentTitleId: a.id },
              reason: "Matched the provider listing.",
            },
            randomUUID(),
          ),
        ).resolves.toMatchObject({ parentTitleId: a.id });
      }
    });

    it("requires an authorized override and reason for a conflicting parent", async () => {
      const { staff, repository, parent } = await fixture();
      const [providerParent, manualParent] = await Promise.all([
        parent(),
        parent(),
      ]);
      const source = game("EDITION", [providerParent.externalId]);
      const { draft } = await repository.create(staff, source, randomUUID());
      const input = {
        id: draft.id,
        revision: draft.revision,
        classification: {
          destination: "GAME_EDITION",
          name: "Deluxe",
          parentTitleId: manualParent.id,
        },
      } as const;
      await expect(
        repository.gameImport.classify(
          staffFixture(staff.userId, ["CONTENT_EDITOR"]),
          input,
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        repository.gameImport.classify(staff, input, randomUUID()),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(
        repository.gameImport.classify(
          staff,
          {
            ...input,
            reason: "Provider relationship points to a different game.",
          },
          randomUUID(),
        ),
      ).resolves.toMatchObject({ parentTitleId: manualParent.id });
    });

    it("allows only authorized editorial overrides and blocks an identity claimed after review", async () => {
      const { staff, repository, parent } = await fixture();
      const base = await parent();
      const source = game("MAIN_GAME", [base.externalId]);
      const { draft } = await repository.create(staff, source, randomUUID());
      const input = {
        id: draft.id,
        revision: draft.revision,
        reason: "Provider listing is a technical release.",
        classification: {
          destination: "GAME_VERSION",
          name: "PC port",
          kind: "TECHNICAL",
        },
      } as const;
      await expect(
        repository.gameImport.classify(
          staffFixture(staff.userId, ["CONTENT_EDITOR"]),
          input,
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const classified = await repository.gameImport.classify(
        staff,
        input,
        randomUUID(),
      );
      const ready = await repository.gameImport.review(
        staff,
        classified,
        randomUUID(),
      );
      await db.titleProviderMapping.create({
        data: {
          ...providerMappingKey(source.candidate.title.identity),
          titleId: base.id,
        },
      });
      await expect(
        repository.gameImport.submit(staff, ready, randomUUID()),
      ).rejects.toMatchObject({ code: "IMPORT_DUPLICATE" });
      expect(
        await db.gameVersion.count({ where: { parentTitleId: base.id } }),
      ).toBe(0);
    });

    it("rolls back a child import if an edition member becomes unavailable after review", async () => {
      const { staff, repository, admin, parent } = await fixture();
      const base = await parent();
      const addOn = (await admin.create(
        staff,
        base.id,
        { destination: "GAME_ADD_ON", name: "Bonus", kind: "DLC" },
        randomUUID(),
      ))!;
      const source = game("EDITION", [base.externalId]);
      const { draft } = await repository.create(staff, source, randomUUID());
      const saved = await repository.gameImport.classify(
        staff,
        {
          ...draft,
          classification: {
            destination: "GAME_EDITION",
            name: "Deluxe",
            addOnIds: [addOn.id],
          },
        },
        randomUUID(),
      );
      const ready = await repository.gameImport.review(
        staff,
        saved,
        randomUUID(),
      );
      await admin.transition(
        staff,
        base.id,
        {
          destination: addOn.destination,
          id: addOn.id,
          revision: addOn.updatedAt.toISOString(),
          action: "archive",
        },
        randomUUID(),
      );
      await expect(
        repository.gameImport.submit(staff, ready, randomUUID()),
      ).rejects.toMatchObject({ code: "GAME_CHILD_INVALID" });
      expect(
        await db.gameEdition.count({ where: { parentTitleId: base.id } }),
      ).toBe(0);
      expect(
        await db.titleProviderMapping.count({
          where: providerMappingKey(source.candidate.title.identity),
        }),
      ).toBe(0);
      expect(
        await db.catalogueImportOperation.count({
          where: { parentTitleId: base.id },
        }),
      ).toBe(0);
      expect(
        await db.editorialImportDraft.findUnique({ where: { id: draft.id } }),
      ).toMatchObject({ status: "READY", revision: ready.revision });
    });

    it("validates edition membership, permissions, approval and parent visibility", async () => {
      const { staff, admin, parent } = await fixture();
      const [base, other] = await Promise.all([parent(), parent()]);
      const version = (await admin.create(
        staff,
        other.id,
        { destination: "GAME_VERSION", name: "Technical", kind: "TECHNICAL" },
        randomUUID(),
      ))!;
      await expect(
        admin.create(
          staff,
          base.id,
          {
            destination: "GAME_EDITION",
            name: "Wrong parent",
            versionId: version.id,
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_MEMBERSHIP" });
      await expect(
        admin.create(
          staff,
          base.id,
          {
            destination: "GAME_EDITION",
            name: "Unrelated game",
            expansionIds: [other.id],
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_MEMBERSHIP" });
      const child = (await admin.create(
        staff,
        base.id,
        { destination: "GAME_ADD_ON", name: "Bonus", kind: "DLC" },
        randomUUID(),
      ))!;
      const selector = {
        id: child.id,
        destination: child.destination,
        revision: child.updatedAt.toISOString(),
      };
      expect(() =>
        admin.transition(
          staffFixture(staff.userId, ["CONTENT_EDITOR"]),
          base.id,
          { ...selector, action: "delete" },
          randomUUID(),
        ),
      ).toThrow("FORBIDDEN");
      await expect(
        admin.transition(
          staff,
          base.id,
          { ...selector, action: "publish" },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
      const approved = (await admin.transition(
        staff,
        base.id,
        { ...selector, action: "approve" },
        randomUUID(),
      ))!;
      await expect(
        admin.transition(
          staff,
          base.id,
          { ...selector, action: "publish" },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const current = {
        ...selector,
        revision: approved.updatedAt.toISOString(),
      };
      await db.title.update({
        where: { id: base.id },
        data: { publicationStatus: "HIDDEN" },
      });
      await expect(
        admin.transition(
          staff,
          base.id,
          { ...current, action: "publish" },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_PARENT" });
      await db.title.update({
        where: { id: base.id },
        data: { publicationStatus: "PUBLISHED" },
      });
      const published = (await admin.transition(
        staff,
        base.id,
        { ...current, action: "publish" },
        randomUUID(),
      ))!;
      expect(published.publicationStatus).toBe("PUBLISHED");
      const deleted = (await admin.transition(
        staff,
        base.id,
        {
          ...current,
          revision: published.updatedAt.toISOString(),
          action: "delete",
        },
        randomUUID(),
      ))!;
      expect(deleted.deletedAt).toBeInstanceOf(Date);
      await expect(
        admin.transition(
          staff,
          base.id,
          {
            ...current,
            revision: deleted.updatedAt.toISOString(),
            action: "restore",
          },
          randomUUID(),
        ),
      ).resolves.toMatchObject({ publicationStatus: "DRAFT", deletedAt: null });
      expect(
        await db.adminAuditEvent.count({
          where: {
            targetId: child.id,
            action: {
              in: [
                "catalogue.game_child.publish",
                "catalogue.game_child.restore",
              ],
            },
          },
        }),
      ).toBe(2);
    });
    it("returns only eligible same-parent options for edition selectors", async () => {
      const { staff, admin, parent } = await fixture();
      const [base, other] = await Promise.all([parent(), parent()]);
      const first = await admin.create(
        staff,
        base.id,
        {
          destination: "GAME_VERSION",
          name: "Technical release",
          kind: "TECHNICAL",
        },
        randomUUID(),
      );
      await admin.create(
        staff,
        other.id,
        {
          destination: "GAME_VERSION",
          name: "Technical release",
          kind: "TECHNICAL",
        },
        randomUUID(),
      );
      const expansion = await db.title.create({
        data: {
          type: "GAME",
          title: "Mountain expansion",
          slug: randomUUID(),
          game: { create: { gameType: "EXPANSION" } },
        },
      });
      await db.titleRelation.create({
        data: {
          sourceTitleId: expansion.id,
          targetTitleId: base.id,
          type: "EXPANSION",
        },
      });
      expect(
        await admin.lookup(staff, {
          kind: "version",
          parentTitleId: base.id,
          query: "technical",
        }),
      ).toEqual([{ id: first?.id, name: "Technical release" }]);
      expect(
        await admin.lookup(staff, {
          kind: "expansion",
          parentTitleId: base.id,
          query: "mountain",
        }),
      ).toEqual([{ id: expansion.id, name: "Mountain expansion" }]);
      expect(
        await admin.lookup(staff, {
          kind: "expansion",
          parentTitleId: other.id,
          query: "mountain",
        }),
      ).toEqual([]);
    });
  },
);

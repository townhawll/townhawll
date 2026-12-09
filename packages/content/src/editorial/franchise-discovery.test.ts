import { describe, it, expect, vi } from "vitest";
import {
  acceptedEditorialSubmission,
  initialEditorialDocument,
  editorialField,
  validateEditorialEdits,
} from "./document.ts";
import { editorialDocumentSchema } from "./contracts.ts";
import { handoff } from "./fixtures.ts";
import {
  discoverGameAdaptation,
  discoverFranchiseMembers,
  validateFranchiseSelections,
  verifyNewFranchises,
} from "./franchise-discovery.ts";

const { members, searchGroups, groupMembers } = vi.hoisted(() => ({
  members: vi.fn(),
  searchGroups: vi.fn(),
  groupMembers: vi.fn(),
}));
vi.mock("@townhawll/integrations/tmdb", () => ({
  createTmdbAdapter: () => ({ collectionMembers: members }),
}));
vi.mock("@townhawll/integrations/igdb", () => ({
  createIgdbAdapter: () => ({ searchGroups, groupMembers }),
}));

it("requires explicit adaptation evidence and an exact member of the named IGDB property", async () => {
  const draft = initialEditorialDocument(handoff("SERIES", "100088"));
  draft.source.title.title = "The Last of Us";
  expect(await discoverGameAdaptation(draft.source)).toEqual([]);
  expect(searchGroups).not.toHaveBeenCalled();

  const provenance = draft.source.title.mappings[0]!;
  draft.source.keywords = editorialField(
    [
      {
        name: "based on video game",
        identity: { provider: "TMDB", entity: "keyword", id: "1" },
        provenance,
      },
    ],
    provenance,
  );
  const franchise = {
    name: "The Last of Us",
    identity: { provider: "IGDB", entity: "franchise", id: "2675" },
  };
  const collection = {
    name: "The Last of Us",
    identity: { provider: "IGDB", entity: "collection", id: "864" },
  };
  searchGroups.mockResolvedValue([
    franchise,
    collection,
    {
      ...franchise,
      name: "The Last of Us Online",
      identity: { ...franchise.identity, id: "3" },
    },
  ]);
  groupMembers.mockResolvedValue([
    { name: "The Last of Us Remastered", id: "2" },
  ]);
  expect(await discoverGameAdaptation(draft.source)).toEqual([]);
  expect(groupMembers).toHaveBeenCalledTimes(2);
  const game = { name: "The Last of Us", id: "1" };
  groupMembers.mockResolvedValue([game]);
  expect(await discoverGameAdaptation(draft.source)).toEqual([
    { group: franchise, games: [game] },
  ]);
});
describe("franchise discovery", () => {
  const doc = initialEditorialDocument(handoff("MOVIE"));
  const group = {
    identity: { provider: "TMDB", entity: "collection", id: "448150" } as const,
    name: "Deadpool Collection",
    provenance: doc.source.title.mappings[0]!,
  };
  doc.source.franchises = editorialField([group], group.provenance);
  const database = {
    franchiseProviderMapping: {
      findMany: vi.fn().mockResolvedValue([{ franchiseId: "db1" }]),
      findUnique: vi.fn().mockResolvedValue({
        franchiseId: "db1",
        franchise: { name: "Deadpool" },
      }),
    },
    franchise: { findMany: vi.fn().mockResolvedValue([]) },
    titleProviderMapping: {
      findMany: vi.fn().mockResolvedValue([
        {
          providerId: "movie:293660",
          title: {
            deletedAt: null,
            publicationStatus: "DRAFT",
            franchises: [{ franchiseId: "db1" }],
          },
        },
      ]),
    },
    title: { findMany: vi.fn().mockResolvedValue([{ title: "Deadpool 2" }]) },
  };
  const db = database as unknown as Parameters<
    typeof discoverFranchiseMembers
  >[0];
  it("separates linked titles, possible duplicates and unmapped titles without creating records", async () => {
    members.mockResolvedValueOnce([
      { id: "293660", name: "Deadpool" },
      { id: "383498", name: "Deadpool 2" },
      { id: "533535", name: "Deadpool & Wolverine" },
    ]);
    const result = await discoverFranchiseMembers(
      db,
      doc,
      "TMDB:collection:448150",
    );
    expect(result.titles.map((row) => row.status)).toEqual([
      "Already linked",
      "Possible name match",
      "No provider mapping",
    ]);
  });
  it("never searches unrelated groups and surfaces provider failure separately from an empty collection", async () => {
    await expect(
      discoverFranchiseMembers(db, doc, "TMDB:collection:111"),
    ).rejects.toThrow();
    members.mockRejectedValueOnce(new Error("Provider unavailable"));
    await expect(
      discoverFranchiseMembers(db, doc, "TMDB:collection:448150"),
    ).rejects.toThrow("Provider unavailable");
  });
  it("can resume a verified editorial choice without a provider call", async () => {
    const prior = structuredClone(doc);
    prior.edits.externalFranchises = [
      {
        identity: { ...group.identity, id: "22" },
        name: "Previously verified",
      },
    ];
    await expect(
      verifyNewFranchises(structuredClone(prior), prior),
    ).resolves.toBeUndefined();
  });
  it("preserves external franchise classification through the draft and submission", async () => {
    const prior = structuredClone(doc);
    const row = {
      identity: { ...group.identity, id: "22" },
      name: "Previously verified",
    };
    prior.edits.externalFranchises = [row];
    const edited = structuredClone(prior);
    edited.edits = validateEditorialEdits(prior, {
      ...edited.edits,
      externalFranchises: [{ ...row, type: "SHARED_UNIVERSE" }],
    });
    await verifyNewFranchises(edited, prior);
    const resumed = editorialDocumentSchema.parse(
      JSON.parse(JSON.stringify(edited)),
    );
    expect(acceptedEditorialSubmission(resumed).externalFranchises).toEqual([
      { ...row, type: "SHARED_UNIVERSE" },
    ]);
  });
  it("rejects selecting both a catalogue franchise and its mapped provider group", async () => {
    const edited = structuredClone(doc);
    edited.edits.catalogueFranchises = [{ id: "db1", name: "Deadpool" }];
    edited.edits.changes.franchises = editorialField([group], group.provenance);
    database.franchise.findMany.mockResolvedValueOnce([
      { id: "db1", name: "Deadpool" },
    ]);
    await expect(validateFranchiseSelections(db, edited)).rejects.toMatchObject(
      { code: "INVALID_INPUT" },
    );
  });
});

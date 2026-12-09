import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { StaffRole, Prisma } from "@townhawll/db";
import { providerMappingKey } from "@townhawll/integrations/identity";
import { handoff, personFixture } from "./fixtures.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import {
  editorialField,
  materializeEditorial,
  values,
  initialEditorialDocument,
  acceptedEditorialSubmission,
} from "./document.ts";
import { staffFixture } from "../fixtures.ts";
import { createEditorialRepository } from "./repository.ts";
import { createEditorialService } from "./service.ts";
import { createCatalogueDiscoveryService } from "../discovery.ts";
import { summarizeProviderTitle } from "../discovery-providers.ts";
import { createIngestionRepository } from "../repository.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error(
      "Editorial tests require a disposable local *_test database.",
    );
}
let db: typeof import("@townhawll/db").db;
let repository: ReturnType<typeof createEditorialRepository>;
const fixture = (type: "MOVIE" | "SERIES" | "GAME" = "MOVIE") =>
  handoff(type, String(randomInt(1000000, 2000000000)));

function countFixtureTitle(
  title: ReturnType<typeof fixture>["candidate"]["title"],
) {
  return db.title.count({
    where: {
      OR: [
        { title: title.title },
        { providerMappings: { some: providerMappingKey(title.identity) } },
      ],
    },
  });
}

function countFixturePeople(
  people: ReturnType<typeof fixture>["candidate"]["people"],
) {
  return db.person.count({
    where: {
      OR: [
        { name: { in: people.map(({ name }) => name) } },
        {
          mappings: {
            some: {
              OR: people.map(({ identity }) => ({
                provider: identity.provider,
                providerPersonId: identity.id,
              })),
            },
          },
        },
      ],
    },
  });
}
async function actor(roles: StaffRole[] = ["CONTENT_EDITOR"]) {
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      emailVerified: new Date(),
      staffRoleAssignments: { create: roles.map((role) => ({ role })) },
    },
  });
  return staffFixture(user.id, roles);
}
describe.skipIf(!enabled)("editorial PostgreSQL guarantees", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    repository = createEditorialRepository(db);
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  it("saves and resumes a large contributor snapshot without duplicating unchanged people", async () => {
    const staff = await actor();
    const input = fixture("SERIES");
    const firstId = randomInt(1_000_000_000, 2_000_000_000);
    input.candidate.people = Array.from({ length: 1_001 }, (_, index) =>
      personFixture(String(firstId + index)),
    );
    const { draft } = await repository.create(staff, input, randomUUID());
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.document.source.people).toHaveLength(1_001);
    expect(materializeEditorial(resumed.document).people).toHaveLength(1_001);
    expect(resumed.document.personDetails ?? []).toHaveLength(0);
  });

  it("saves only explicitly selected franchise memberships and preserves them on resume", async () => {
    const staff = await actor();
    const input = fixture();
    const provenance = input.candidate.title.mappings[0]!;
    const franchise = {
      identity: {
        provider: "TMDB",
        entity: "collection",
        id: "448150",
      } as const,
      name: "Deadpool Collection",
      provenance,
    };
    input.candidate.franchises = editorialField([franchise], provenance);
    const franchiseScope = { where: { name: franchise.name } };
    const franchiseCount = await db.franchise.count(franchiseScope);
    const { draft } = await repository.create(staff, input, randomUUID());
    expect(values(materializeEditorial(draft.document).franchises)).toEqual([]);
    await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: {
          ...draft.document.edits,
          changes: {
            ...draft.document.edits.changes,
            franchises: editorialField([franchise], provenance),
          },
        },
      },
      randomUUID(),
    );
    const resumed = await repository.get(staff, draft.id);
    expect(
      values(
        acceptedEditorialSubmission(resumed.document).candidate.franchises,
      ),
    ).toEqual([franchise]);
    await expect(
      repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: draft.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await countFixtureTitle(input.candidate.title)).toBe(0);
    expect(await db.franchise.count(franchiseScope)).toBe(franchiseCount);
  });
  it("persists ordered featured crew and explicit removals without modifying credits or canonical records", async () => {
    const staff = await actor(),
      source = contributorHandoff(
        "MOVIE",
        [
          { id: "1", job: "Director" },
          { id: "2", job: "Screenplay" },
          { id: "3", job: "Executive Producer" },
          { id: "4", job: null, type: "CAST", order: 0 },
          { id: "5", job: null, type: "CAST", order: 1 },
        ],
        String(randomInt(1000000, 2000000000)),
      );
    for (const person of source.candidate.people) {
      person.name = `${source.candidate.title.title} contributor ${person.identity.id}`;
    }
    const personCount = await countFixturePeople(source.candidate.people);
    let { draft } = await repository.create(staff, source, randomUUID());
    expect(
      draft.document.edits.featuredCrew?.map((identity) => identity.id),
    ).toEqual(["1", "2"]);
    const selection = [
      source.candidate.people[2]!.identity,
      source.candidate.people[0]!.identity,
    ];
    const castSelection = [
      source.candidate.people[4]!.identity,
      source.candidate.people[3]!.identity,
    ];
    draft = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: {
          ...draft.document.edits,
          featuredCrew: selection,
          featuredCast: castSelection,
        },
      },
      randomUUID(),
    );
    expect(
      (await repository.create(staff, source, randomUUID())).draft.document
        .edits.featuredCrew,
    ).toEqual(selection);
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.document.edits.featuredCrew).toEqual(selection);
    expect(resumed.document.edits.featuredCast).toEqual(castSelection);
    expect(
      (await repository.create(staff, source, randomUUID())).draft.document
        .edits.featuredCast,
    ).toEqual(castSelection);
    expect(materializeEditorial(resumed.document).credits).toEqual(
      source.candidate.credits,
    );
    await expect(
      repository.save(
        staff,
        {
          id: draft.id,
          revision: 0,
          currentStep: 5,
          edits: { ...draft.document.edits, featuredCrew: [] },
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      repository.save(
        await actor(),
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: draft.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      repository.save(
        await actor(["TECHNICAL_ADMIN"]),
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: draft.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: {
            ...draft.document.edits,
            featuredCrew: [
              { provider: "TMDB", entity: "person", id: "999999" },
            ],
          },
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    draft = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: { ...draft.document.edits, featuredCrew: [], featuredCast: [] },
      },
      randomUUID(),
    );
    expect(
      (await repository.get(staff, draft.id)).document.edits.featuredCrew,
    ).toEqual([]);
    expect(
      (await repository.get(staff, draft.id)).document.edits.featuredCast,
    ).toEqual([]);
    expect(await countFixtureTitle(source.candidate.title)).toBe(0);
    expect(await countFixturePeople(source.candidate.people)).toBe(personCount);
    expect(
      await db.adminAuditEvent.count({
        where: {
          actorId: staff.userId,
          action: "catalogue.draft.saved",
          targetId: draft.id,
        },
      }),
    ).toBe(2);
  });
  it.each(["MOVIE", "SERIES"] as const)(
    "retains ordered %s featured cast and crew at the validated acceptance boundary",
    async (type) => {
      const staff = await actor(),
        source = contributorHandoff(
          type,
          type === "SERIES"
            ? [
                { id: "1", job: "Creator", type: "CREATOR" },
                { id: "2", job: "Showrunner" },
                { id: "4", job: null, type: "CAST", order: 0 },
                { id: "5", job: null, type: "CAST", order: 1 },
              ]
            : [
                { id: "1", job: "Director" },
                { id: "2", job: "Screenplay" },
                { id: "4", job: null, type: "CAST", order: 0 },
                { id: "5", job: null, type: "CAST", order: 1 },
              ],
          String(randomInt(1000000, 2000000000)),
        );
      const { draft } = await repository.create(staff, source, randomUUID());
      const selection = [...draft.document.edits.featuredCrew!].reverse();
      const castSelection = [...draft.document.edits.featuredCast!].reverse();
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 7,
          edits: {
            ...draft.document.edits,
            featuredCrew: selection,
            featuredCast: castSelection,
            changes: {
              ...draft.document.edits.changes,
              people: source.candidate.people.map((person) => ({
                ...person,
                biography: editorialField(
                  `${person.name} has a reviewed professional biography.`,
                  person.provenance,
                ),
              })),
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
      const service = createEditorialService({
        requireStaff: () => Promise.resolve(staff),
        repository,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 30,
            retryAfterSeconds: 0,
          }),
      });
      const unfinished = await service.review(
        { action: "review", id: draft.id, revision: saved.revision },
        randomUUID(),
      );
      expect(unfinished.review.ready).toBe(false);
      expect(
        unfinished.review.errors.some(
          (issue) => issue.code === "FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED",
        ),
      ).toBe(true);
      let acceptedPeople = unfinished.draft;
      for (const identity of [...selection, ...castSelection]) {
        acceptedPeople = await repository.biography(
          staff,
          {
            id: draft.id,
            revision: acceptedPeople.revision,
            identity,
            decision: "ACCEPTED",
          },
          randomUUID(),
        );
      }
      const reviewed = await service.review(
        { action: "review", id: draft.id, revision: acceptedPeople.revision },
        randomUUID(),
      );
      expect(reviewed.review.ready).toBe(true);
      expect(
        (
          await service.accepted(
            draft.id,
            reviewed.draft.revision,
            randomUUID(),
          )
        ).featuredCrew,
      ).toEqual(selection);
      expect(
        (
          await service.accepted(
            draft.id,
            reviewed.draft.revision,
            randomUUID(),
          )
        ).featuredCast,
      ).toEqual(castSelection);
      expect(
        materializeEditorial((await repository.get(staff, draft.id)).document)
          .credits,
      ).toEqual(source.candidate.credits);
    },
  );
  it("protects featured-cast saves against concurrent overwrites and resumes older drafts without populating absent fields", async () => {
    const staff = await actor(),
      source = contributorHandoff(
        "MOVIE",
        undefined,
        String(randomInt(1000000, 2000000000)),
      );
    const { draft } = await repository.create(staff, source, randomUUID());
    const results = await Promise.allSettled([
      repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: { ...draft.document.edits, featuredCast: [] },
        },
        randomUUID(),
      ),
      repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: {
            ...draft.document.edits,
            featuredCast: [source.candidate.people[3]!.identity],
          },
        },
        randomUUID(),
      ),
    ]);
    const winners = results.filter((result) => result.status === "fulfilled");
    expect(winners).toHaveLength(1);
    const winner = winners[0]!;
    if (winner.status !== "fulfilled") throw new Error("Expected save winner");
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.document.edits.featuredCast).toEqual(
      winner.value.document.edits.featuredCast,
    );
    const edits = { ...resumed.document.edits };
    delete edits.featuredCast;
    const saved = await repository.save(
      staff,
      { id: draft.id, revision: resumed.revision, currentStep: 5, edits },
      randomUUID(),
    );
    expect(
      (await repository.get(staff, draft.id)).document.edits.featuredCast,
    ).toBeUndefined();
    expect(saved.document.edits.featuredCrew).toEqual(
      draft.document.edits.featuredCrew,
    );
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "persists and resumes explicit %s anime decisions made in Basics",
    async (type) => {
      const staff = await actor();
      let { draft } = await repository.create(
        staff,
        fixture(type),
        randomUUID(),
      );
      const original = structuredClone(draft.document.source);
      for (const choice of [false, true]) {
        draft = await repository.save(
          staff,
          {
            id: draft.id,
            revision: draft.revision,
            currentStep: 1,
            edits: {
              ...draft.document.edits,
              changes: {
                ...draft.document.edits.changes,
                title: {
                  isAnime: editorialField(choice, original.title.mappings[0]!),
                },
              },
            },
          },
          randomUUID(),
        );
        const resumed = await repository.get(staff, draft.id);
        expect(
          acceptedEditorialSubmission(resumed.document).candidate.title.isAnime,
        ).toMatchObject({
          value: choice,
          certainty: "PROVIDED",
          evidence: ["EDITORIAL_EDIT"],
        });
        expect(resumed.currentStep).toBe(1);
        expect(resumed.document.source).toEqual(original);
      }
      expect(await countFixtureTitle(original.title)).toBe(0);
    },
  );
  it("resumes, saves, resolves people and readies a legacy age bucket without rewriting immutable source JSON", async () => {
    const staff = await actor();
    const handoff = fixture();
    handoff.candidate.people = [personFixture()];
    const document = initialEditorialDocument(handoff);
    const provenance = document.source.title.mappings[0]!;
    const legacySource = {
      ...document.source,
      title: {
        ...document.source.title,
        ageRating: {
          state: "known",
          certainty: "INFERRED",
          evidence: ["Mapped MPA classification to TownHawll display bucket."],
          value: {
            normalizedAgeRating: "All ages",
            effectiveCertification: "G",
            effectiveCertificationSystem: "MPA",
            effectiveCertificationCountry: "US",
          },
          provenance,
        },
      },
    };
    const identity = document.source.title.identity;
    const row = await db.editorialImportDraft.create({
      data: {
        creatorId: staff.userId,
        lastEditorId: staff.userId,
        provider: identity.provider,
        providerEntity: identity.entity,
        providerExternalId: identity.id,
        titleType: "MOVIE",
        data: JSON.parse(
          JSON.stringify({ ...document, source: legacySource }),
        ) as Prisma.InputJsonValue,
      },
    });
    const resumed = await repository.get(staff, row.id);
    expect(resumed.document.source.title.ageRating).toMatchObject({
      value: { normalizedAgeRating: "3+", effectiveCertification: "G" },
    });
    const saved = await repository.save(
      staff,
      {
        id: row.id,
        revision: row.revision,
        currentStep: 3,
        edits: resumed.document.edits,
      },
      randomUUID(),
    );
    const detailed = await repository.person(
      staff,
      row.id,
      saved.revision,
      document.source.people[0]!.identity,
      () =>
        Promise.resolve({
          ...personFixture(),
          biography: editorialField("Biography", provenance),
          detailStatus: "AVAILABLE",
        }),
      randomUUID(),
    );
    const ready = await repository.transition(
      staff,
      row.id,
      detailed.revision,
      "READY",
      randomUUID(),
    );
    if (!ready) throw new Error("Expected ready draft");
    expect(
      acceptedEditorialSubmission(ready.document).candidate.title.ageRating,
    ).toMatchObject({
      value: { normalizedAgeRating: "3+", effectiveCertification: "G" },
    });
    const stored = await db.editorialImportDraft.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(stored.data).toMatchObject({ source: legacySource });
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "saves and resumes %s audio edits without evidence or canonical writes",
    async (type) => {
      const staff = await actor();
      const { draft } = await repository.create(
        staff,
        fixture(type),
        randomUUID(),
      );
      const source = draft.document.source.title.mappings[0]!;
      const metadata = {
        originalLanguageCode: editorialField("English", source),
        dubbedLanguageCodes: editorialField(["Hindi", "hi", "Tamil"], source),
      };
      const saved = await repository.save(
        staff,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 4,
          edits: {
            ...draft.document.edits,
            changes:
              type === "GAME"
                ? {
                    gameMetadata: {
                      primaryLanguageCode: editorialField("English", source),
                      audioLanguageCodes: editorialField(
                        ["Hindi", "hi", "Tamil"],
                        source,
                      ),
                    },
                  }
                : type === "MOVIE"
                  ? { movie: metadata }
                  : { series: metadata },
          },
        },
        randomUUID(),
      );
      const resumed = await repository.get(staff, saved.id);
      const title = materializeEditorial(resumed.document).title;
      expect(title.type).toBe(type);
      expect(
        title.type === "GAME"
          ? title.metadata.audioLanguageCodes
          : title.metadata.dubbedLanguageCodes,
      ).toMatchObject({ value: ["hi", "ta"] });
      expect(await countFixtureTitle(draft.document.source.title)).toBe(0);
    },
  );
  it("saves, resumes, accepts and clears watch links without canonical writes or source replacement", async () => {
    const staff = await actor(),
      source = fixture();
    const provenance = source.candidate.title.mappings[0]!;
    const netflix = await db.watchProvider.upsert({
      where: { provider_providerId: { provider: "TMDB", providerId: "8" } },
      create: { provider: "TMDB", providerId: "8", name: "Netflix" },
      update: {},
    });
    const prime = await db.watchProvider.create({
      data: { provider: "TMDB", providerId: randomUUID(), name: "Prime Video" },
    });
    const original = {
      identity: {
        provider: "TMDB",
        entity: "watch_provider",
        id: "8",
      } as const,
      name: "Netflix",
      regionCode: "IN",
      accessType: "SUBSCRIPTION" as const,
      sourceUrl: `https://www.themoviedb.org/movie/${source.candidate.title.identity.id}/watch?locale=IN`,
      logoUrl: null,
      displayPriority: 1,
      attribution: "JustWatch" as const,
      provenance,
    };
    source.candidate.watchProviders = editorialField([original], provenance);
    const { draft } = await repository.create(staff, source, randomUUID());
    const providerScope = {
      where: {
        OR: [
          {
            provider: original.identity.provider,
            providerId: original.identity.id,
          },
          { provider: prime.provider, providerId: prime.providerId },
        ],
      },
    };
    const providers = await db.watchProvider.count(providerScope);
    const availabilityScope = { where: { watchProviderId: prime.id } };
    expect(
      (await repository.watchProviders(staff)).map((row) => row.id),
    ).toContain(prime.id);
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: 0,
        currentStep: 4,
        edits: {
          ...draft.document.edits,
          changes: {
            ...draft.document.edits.changes,
            title: { isAnime: editorialField(false, provenance) },
            watchProviders: editorialField(
              [
                {
                  ...original,
                  watchUrl: "https://www.netflix.com/title/80000001",
                },
              ],
              provenance,
            ),
          },
          manualWatchProviders: [
            {
              watchProviderId: prime.id,
              regionCode: "US",
              accessType: "RENT",
              watchUrl: "https://www.primevideo.com/detail/EXAMPLE",
            },
          ],
        },
      },
      randomUUID(),
    );
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.currentStep).toBe(4);
    expect(resumed.document.edits).toEqual(saved.document.edits);
    expect(
      values(materializeEditorial(resumed.document).watchProviders)[0],
    ).toMatchObject({
      watchUrl: "https://www.netflix.com/title/80000001",
      sourceUrl: original.sourceUrl,
    });
    expect(resumed.document.source.watchProviders).toEqual(
      draft.document.source.watchProviders,
    );
    const service = createEditorialService({
      requireStaff: () => Promise.resolve(staff),
      repository,
      rateLimit: () =>
        Promise.resolve({ allowed: true, remaining: 30, retryAfterSeconds: 0 }),
    });
    const reviewed = await service.review(
      { action: "review", id: draft.id, revision: resumed.revision },
      randomUUID(),
    );
    expect(reviewed.review.ready).toBe(true);
    const accepted = await service.accepted(
      draft.id,
      reviewed.draft.revision,
      randomUUID(),
    );
    expect(accepted.submission.manualWatchProviders).toEqual(
      resumed.document.edits.manualWatchProviders,
    );
    expect(
      values(accepted.submission.candidate.watchProviders)[0]?.watchUrl,
    ).toBe("https://www.netflix.com/title/80000001");
    for (const manual of [
      [
        {
          watchProviderId: netflix.id,
          regionCode: "IN",
          accessType: "SUBSCRIPTION",
        },
      ],
      [
        {
          watchProviderId: prime.id,
          regionCode: "IN",
          accessType: "RENT",
          watchUrl: "https://www.netflix.com/title/1",
        },
      ],
      [
        {
          watchProviderId: "unknown-provider",
          regionCode: "IN",
          accessType: "BUY",
        },
      ],
    ])
      await expect(
        repository.save(
          staff,
          {
            id: draft.id,
            revision: reviewed.draft.revision,
            currentStep: 4,
            edits: { ...resumed.document.edits, manualWatchProviders: manual },
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const cleared = await repository.save(
      staff,
      {
        id: draft.id,
        revision: reviewed.draft.revision,
        currentStep: 4,
        edits: {
          ...resumed.document.edits,
          manualWatchProviders: [],
          changes: {
            watchProviders: editorialField(
              [{ ...original, watchUrl: "" }],
              provenance,
            ),
          },
        },
      },
      randomUUID(),
    );
    expect(cleared.document.edits.manualWatchProviders).toEqual([]);
    expect(
      values(materializeEditorial(cleared.document).watchProviders)[0]
        ?.watchUrl,
    ).toBeNull();
    expect(await countFixtureTitle(source.candidate.title)).toBe(0);
    expect(await db.watchProvider.count(providerScope)).toBe(providers);
    expect(await db.titleWatchProvider.count(availabilityScope)).toBe(0);
  });
  it("previews legacy draft slugs without writing on read and requires renewed validation", async () => {
    const staff = await actor(),
      { draft } = await repository.create(staff, fixture(), randomUUID());
    const legacy = {
      ...draft.document,
      edits: {
        ...draft.document.edits,
        canonical: {
          ...draft.document.edits.canonical,
          slug: "legacy-yearless",
        },
      },
    };
    await db.editorialImportDraft.update({
      where: { id: draft.id },
      data: {
        data: JSON.parse(JSON.stringify(legacy)) as Prisma.InputJsonValue,
        revision: 1,
        status: "READY",
      },
    });
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.status).toBe("WORKING");
    expect(
      (await repository.list(staff)).find((row) => row.id === draft.id)?.status,
    ).toBe("WORKING");
    expect(resumed.document.edits.canonical.slug).toMatch(/-2020$/);
    expect(
      (
        await db.editorialImportDraft.findUniqueOrThrow({
          where: { id: draft.id },
        })
      ).revision,
    ).toBe(1);
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: 1,
        currentStep: 1,
        edits: resumed.document.edits,
      },
      randomUUID(),
    );
    expect(saved.document.edits.canonical.slug).toBe(
      resumed.document.edits.canonical.slug,
    );
    const audit = await db.adminAuditEvent.findFirstOrThrow({
      where: { targetId: draft.id, action: "catalogue.draft.saved" },
    });
    expect(audit.changes).toMatchObject({
      editorialStatus: { before: "READY", after: "WORKING" },
    });
  });
  it("persists new-person details and custom videos without creating canonical people or titles", async () => {
    const staff = await actor(),
      source = fixture(),
      person = personFixture(String(randomInt(1000000, 2000000000)));
    person.name = `${source.candidate.title.title} actor`;
    source.candidate.people = [person];
    const before = await countFixturePeople([person]),
      { draft } = await repository.create(staff, source, randomUUID());
    const fetchPerson = vi.fn(() =>
      Promise.resolve({
        ...person,
        biography: editorialField(
          "Complete provider biography",
          person.provenance,
        ),
        birthday: editorialField("1970-01-02", person.provenance),
        placeOfBirth: editorialField("Example city", person.provenance),
        detailStatus: "AVAILABLE" as const,
      }),
    );
    const detailed = await repository.person(
      staff,
      draft.id,
      0,
      person.identity,
      fetchPerson,
      randomUUID(),
    );
    expect(detailed.document.personDetails?.[0]).toMatchObject({
      existingPersonId: null,
      person: { biography: { value: "Complete provider biography" } },
    });
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: 1,
        currentStep: 5,
        edits: {
          ...detailed.document.edits,
          customVideos: [
            {
              platform: "YouTube",
              externalKey: "abcdefghijk",
              label: "Official trailer",
              type: "TRAILER",
            },
          ],
          selectedVideos: ["YouTube:abcdefghijk"],
          primaryVideoKey: "YouTube:abcdefghijk",
        },
      },
      randomUUID(),
    );
    const resumed = await repository.get(staff, draft.id);
    expect(saved.revision).toBe(2);
    expect(
      materializeEditorial(resumed.document).people[0]?.birthday,
    ).toMatchObject({ value: "1970-01-02" });
    expect(resumed.document.edits.customVideos?.[0]?.label).toBe(
      "Official trailer",
    );
    await repository.person(
      staff,
      draft.id,
      2,
      person.identity,
      fetchPerson,
      randomUUID(),
    );
    expect(fetchPerson).toHaveBeenCalledOnce();
    expect(await countFixturePeople([person])).toBe(before);
    expect(
      await db.title.count({
        where: { slug: resumed.document.edits.canonical.slug },
      }),
    ).toBe(0);
  });
  it("resolves existing people by exact provider mapping and saves their canonical context without a provider fetch", async () => {
    const staff = await actor(),
      source = fixture(),
      reference = personFixture(String(randomInt(1000000, 2000000000)));
    source.candidate.people = [reference];
    const existing = await db.person.create({
      data: {
        name: "Canonical actor",
        biography: "Stored biography",
        birthday: new Date("1960-02-03T00:00:00Z"),
        placeOfBirth: "Stored birthplace",
        mappings: {
          create: { provider: "TMDB", providerPersonId: reference.identity.id },
        },
      },
    });
    const { draft } = await repository.create(staff, source, randomUUID());
    expect(draft.document.personDetails?.[0]).toMatchObject({
      existingPersonId: existing.id,
      person: {
        name: "Canonical actor",
        biography: { value: "Stored biography" },
      },
    });
    const fetchPerson = vi.fn(() => Promise.resolve(reference));
    const loaded = await repository.person(
      staff,
      draft.id,
      0,
      reference.identity,
      fetchPerson,
      randomUUID(),
    );
    expect(fetchPerson).not.toHaveBeenCalled();
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: 1,
        currentStep: 5,
        edits: loaded.document.edits,
      },
      randomUUID(),
    );
    expect(
      (await repository.get(staff, saved.id)).document.personDetails?.[0]
        ?.existingPersonId,
    ).toBe(existing.id);
    expect(
      (await db.person.findUniqueOrThrow({ where: { id: existing.id } }))
        .biography,
    ).toBe("Stored biography");
  });
  it("guards person lookup ownership and revision, retaining newer data during concurrent resolution", async () => {
    const staff = await actor(),
      other = await actor(),
      source = fixture(),
      person = personFixture(String(randomInt(1000000, 2000000000)));
    source.candidate.people = [person];
    const { draft } = await repository.create(staff, source, randomUUID()),
      fetchPerson = vi.fn(() =>
        Promise.resolve({
          ...person,
          detailStatus: "AVAILABLE" as const,
        }),
      );
    await expect(
      repository.person(
        other,
        draft.id,
        0,
        person.identity,
        fetchPerson,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      repository.person(
        staff,
        draft.id,
        99,
        person.identity,
        fetchPerson,
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fetchPerson).not.toHaveBeenCalled();
    const results = await Promise.allSettled([
      repository.person(
        staff,
        draft.id,
        0,
        person.identity,
        fetchPerson,
        randomUUID(),
      ),
      repository.person(
        staff,
        draft.id,
        0,
        person.identity,
        fetchPerson,
        randomUUID(),
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await repository.get(staff, draft.id)).revision).toBe(1);
    expect(
      await db.adminAuditEvent.count({
        where: {
          targetId: draft.id,
          action: "catalogue.draft.person_resolved",
        },
      }),
    ).toBe(1);
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "creates and resumes a %s working draft without creating a Title",
    async (type) => {
      const staff = await actor(),
        source = fixture(type);
      const { draft } = await repository.create(staff, source, randomUUID());
      const edits = {
        ...draft.document.edits,
        canonical: { title: "", slug: "" },
        visitedSteps: [1, 2, 3, 4, 5],
      };
      const saved = await repository.save(
        staff,
        { id: draft.id, revision: 0, currentStep: 5, edits },
        randomUUID(),
      );
      expect(saved.revision).toBe(1);
      expect(
        (await repository.get(staff, draft.id)).document.edits.canonical.title,
      ).toBe("");
      expect((await repository.get(staff, draft.id)).currentStep).toBe(5);
      expect(await countFixtureTitle(source.candidate.title)).toBe(0);
      expect(
        (await repository.list(staff)).some((row) => row.id === draft.id),
      ).toBe(true);
    },
  );
  it("concurrent generation reuses exactly one active draft and one creation audit", async () => {
    const staff = await actor(),
      source = fixture();
    const results = await Promise.all([
      repository.create(staff, source, randomUUID()),
      repository.create(staff, source, randomUUID()),
    ]);
    expect(results[0].draft.id).toBe(results[1].draft.id);
    expect(results.filter((row) => !row.reused)).toHaveLength(1);
    expect(
      await db.adminAuditEvent.count({
        where: {
          targetId: results[0].draft.id,
          action: "catalogue.draft.created",
        },
      }),
    ).toBe(1);
  });
  it("two concurrent saves have one winner and preserve the winner's data", async () => {
    const staff = await actor(),
      { draft } = await repository.create(staff, fixture(), randomUUID());
    const results = await Promise.allSettled(
      ["First editor tab", "Second editor tab"].map((title) =>
        repository.save(
          staff,
          {
            id: draft.id,
            revision: 0,
            currentStep: 2,
            edits: {
              ...draft.document.edits,
              canonical: { ...draft.document.edits.canonical, title },
            },
          },
          randomUUID(),
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
    expect((await repository.get(staff, draft.id)).revision).toBe(1);
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: draft.id, action: "catalogue.draft.saved" },
      }),
    ).toBe(1);
  });
  it("enforces creator scope, privileged editorial override and no technical-editorial bypass", async () => {
    const creator = await actor(),
      other = await actor(),
      admin = await actor(["ADMIN"]),
      technical = await actor(["TECHNICAL_ADMIN"]),
      source = fixture();
    const { draft } = await repository.create(creator, source, randomUUID());
    await expect(repository.get(other, draft.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      repository.save(
        other,
        {
          id: draft.id,
          revision: 0,
          currentStep: 1,
          edits: draft.document.edits,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      repository.transition(other, draft.id, 0, "DISCARDED", randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      repository.active(other, source.candidate.title.identity),
    ).rejects.toMatchObject({ code: "IN_USE" });
    expect((await repository.get(admin, draft.id)).id).toBe(draft.id);
    await expect(repository.get(technical, draft.id)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(
      (await repository.list(other)).some((row) => row.id === draft.id),
    ).toBe(false);
  });
  it("discard clears editable data, preserves audit history and releases the active identity", async () => {
    const staff = await actor(),
      source = fixture(),
      { draft } = await repository.create(staff, source, randomUUID());
    await repository.transition(staff, draft.id, 0, "DISCARDED", randomUUID());
    expect(
      (
        await db.editorialImportDraft.findUniqueOrThrow({
          where: { id: draft.id },
        })
      ).data,
    ).toEqual({ version: 1, discarded: true });
    await expect(repository.get(staff, draft.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      (await repository.create(staff, source, randomUUID())).draft.id,
    ).not.toBe(draft.id);
    expect(
      await db.adminAuditEvent.count({
        where: { targetId: draft.id, action: "catalogue.draft.discarded" },
      }),
    ).toBe(1);
    expect(await countFixtureTitle(source.candidate.title)).toBe(0);
  });
  it("rolls back draft creation when its audit insert fails", async () => {
    const staff = await actor(),
      source = fixture();
    await expect(repository.create(staff, source, "bad")).rejects.toThrow();
    expect(
      await repository.active(staff, source.candidate.title.identity),
    ).toBeNull();
  });
  it("database constraints reject invalid progress, bypassed revisions and source replacement", async () => {
    const staff = await actor(),
      { draft } = await repository.create(staff, fixture(), randomUUID());
    await expect(
      db.editorialImportDraft.update({
        where: { id: draft.id },
        data: { currentStep: 9, revision: { increment: 1 } },
      }),
    ).rejects.toThrow();
    await expect(
      db.editorialImportDraft.update({
        where: { id: draft.id },
        data: { currentStep: 2 },
      }),
    ).rejects.toThrow();
    const forged = structuredClone(draft.document);
    forged.source.title.title = "Forged provider source";
    await expect(
      db.editorialImportDraft.update({
        where: { id: draft.id },
        data: {
          data: JSON.parse(JSON.stringify(forged)) as Prisma.InputJsonValue,
          revision: { increment: 1 },
        },
      }),
    ).rejects.toThrow();
  });
  it("complete authorized search → generate → durable draft → validation never creates catalogue rows", async () => {
    const staff = await actor(),
      source = fixture(),
      summary = summarizeProviderTitle(source.candidate.title),
      ingestion = createIngestionRepository(db);
    const service = createEditorialService({
      requireStaff: () => Promise.resolve(staff),
      repository,
      rateLimit: () =>
        Promise.resolve({ allowed: true, remaining: 10, retryAfterSeconds: 0 }),
    });
    let detailCalls = 0;
    const discovery = createCatalogueDiscoveryService({
      requireStaff: () => Promise.resolve(staff),
      secret: () => "s".repeat(32),
      duplicates: (input) => ingestion.checkDuplicates(input),
      rateLimit: () =>
        Promise.resolve({ allowed: true, remaining: 10, retryAfterSeconds: 0 }),
      findWorkingDraft: (_actor, identity) =>
        repository.active(staff, identity),
      persistCandidate: async (_actor, handoff, requestId) => {
        const result = await repository.create(staff, handoff, requestId);
        return { id: result.draft.id, reused: result.reused };
      },
      providers: {
        search: () => Promise.resolve({ summaries: [summary], nextPage: null }),
        lookup: () => Promise.resolve(summary),
        details: () => {
          detailCalls++;
          return Promise.resolve(source.candidate);
        },
        supplement: () => Promise.resolve(undefined),
      },
    });
    const search = await discovery.search(
      { mode: "id", type: "MOVIE", id: summary.identity.id },
      randomUUID(),
    );
    const generated = await discovery.generate(
      search.results[0]!.source,
      randomUUID(),
    );
    if (generated.status !== "draft")
      throw new Error("Expected durable draft.");
    expect(
      await discovery.generate(search.results[0]!.source, randomUUID()),
    ).toMatchObject({
      status: "draft",
      draftId: generated.draftId,
      reused: true,
    });
    expect(detailCalls).toBe(1);
    const working = await repository.get(staff, generated.draftId);
    const confirmed = await repository.save(
      staff,
      {
        id: working.id,
        revision: working.revision,
        currentStep: 1,
        edits: {
          ...working.document.edits,
          changes: {
            title: {
              isAnime: editorialField(
                false,
                working.document.source.title.mappings[0]!,
              ),
            },
          },
        },
      },
      randomUUID(),
    );
    const reviewed = await service.review(
      { action: "review", id: generated.draftId, revision: confirmed.revision },
      randomUUID(),
    );
    expect(reviewed.review.ready).toBe(true);
    expect(reviewed.draft.status).toBe("READY");
    const accepted = await service.accepted(
      generated.draftId,
      reviewed.draft.revision,
      randomUUID(),
    );
    expect(accepted.submission.canonical.title).toBe(
      source.candidate.title.title,
    );
    expect(accepted.submission.candidate).not.toHaveProperty("recommendations");
    await expect(
      service.accepted(generated.draftId, 0, randomUUID()),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await countFixtureTitle(source.candidate.title)).toBe(0);
    expect(
      await db.catalogueImportOperation.count({
        where: {
          provider: summary.identity.provider,
          providerEntity: summary.identity.entity,
          providerExternalId: summary.identity.id,
        },
      }),
    ).toBe(0);
    const saved = await repository.save(
      staff,
      {
        id: generated.draftId,
        revision: reviewed.draft.revision,
        currentStep: 1,
        edits: reviewed.draft.document.edits,
      },
      randomUUID(),
    );
    expect(saved.status).toBe("WORKING");
    await expect(
      service.accepted(generated.draftId, saved.revision, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_READY" });
  });
});

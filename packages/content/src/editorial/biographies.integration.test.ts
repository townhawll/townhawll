import { randomInt, randomUUID } from "node:crypto";
import type { Prisma } from "@townhawll/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEditorialRepository } from "./repository.ts";
import { createEditorialService } from "./service.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import { personFixture } from "./fixtures.ts";
import { BIOGRAPHY_RULES_VERSION } from "./biography-contracts.ts";
import { createTmdbAdapter } from "@townhawll/integrations/tmdb";
import { fixtureTitleWhere, staffFixture } from "../fixtures.ts";
import {
  acceptedEditorialSubmission,
  editPersonBiography,
  editorialField,
  materializeEditorial,
} from "./document.ts";

const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const u = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
    !u.pathname.endsWith("_test")
  )
    throw Error("Biography tests require a disposable local *_test database.");
}
let db: typeof import("@townhawll/db").db,
  repository: ReturnType<typeof createEditorialRepository>;
async function actor() {
  const row = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, emailVerified: new Date() },
  });
  return staffFixture(row.id, ["CONTENT_EDITOR"]);
}
function source() {
  const base = randomInt(1000000, 1000000000);
  return contributorHandoff(
    "MOVIE",
    [
      { id: String(base), job: "Director" },
      { id: String(base), job: null, type: "CAST", order: 0 },
      { id: String(base + 1), job: "Screenplay" },
      { id: String(base + 2), job: "Executive Producer" },
    ],
    String(base),
  );
}
function details(id: string) {
  const p = personFixture(id);
  return {
    ...p,
    name: `Person ${id}`,
    detailStatus: "AVAILABLE" as const,
    biography: editorialField(
      `Person ${id} is a director and actor. Their credits include several independent films and television dramas.`,
      p.provenance,
    ),
  };
}
describe.skipIf(!enabled)("biography PostgreSQL draft guarantees", () => {
  beforeAll(async () => {
    ({ db } = await import("@townhawll/db"));
    repository = createEditorialRepository(db);
    await db.$connect();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  it.each(["featuredCast", "featuredCrew"] as const)(
    "prepares a newly added %s member after loading their raw person details",
    async (field) => {
      const staff = await actor(),
        handoff = source(),
        person = handoff.candidate.people[field === "featuredCast" ? 0 : 2]!;
      const raw = `${person.name} is an actor and director who works in film and television. They studied acting and filmmaking at a film school before pursuing a career in independent cinema. They won a Filmfare Award.`;
      const fetchPerson = vi.fn((id: string) => {
        const detail = details(id);
        return Promise.resolve({
          ...detail,
          biography: editorialField(raw, detail.provenance),
        });
      });
      const service = createEditorialService({
        requireStaff: () => Promise.resolve(staff),
        repository,
        fetchPerson,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 30,
            retryAfterSeconds: 0,
          }),
      });
      let { draft } = await repository.create(staff, handoff, randomUUID());
      draft = await service.save(
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: {
            ...draft.document.edits,
            featuredCast: [],
            featuredCrew: [],
          },
        },
        randomUUID(),
      );
      draft = await service.person(
        {
          action: "person",
          id: draft.id,
          revision: draft.revision,
          identity: person.identity,
        },
        randomUUID(),
      );
      expect(draft.document.biographies ?? []).toEqual([]);
      const other = handoff.candidate.people[1]!;
      draft = await service.save(
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 5,
          edits: {
            ...draft.document.edits,
            featuredCrew: [other.identity],
            [field]:
              field === "featuredCrew"
                ? [other.identity, person.identity]
                : [person.identity],
          },
        },
        randomUUID(),
      );
      fetchPerson.mockClear();
      const prepared = await service.biographies(
        {
          action: "biographies",
          id: draft.id,
          revision: draft.revision,
          identity: person.identity,
        },
        randomUUID(),
      );
      expect(fetchPerson.mock.calls.map(([id]) => id)).toEqual([
        person.identity.id,
      ]);
      expect(prepared.document.biographies?.map((row) => row.identity)).toEqual(
        [person.identity],
      );
      const biography = materializeEditorial(
        (await repository.get(staff, draft.id)).document,
      ).people.find((row) => row.identity.id === person.identity.id)?.biography;
      expect(biography?.state).toBe("known");
      const text = biography?.state === "known" ? biography.value : "";
      expect(text).toContain("studied acting and filmmaking");
      expect(text).not.toContain("Filmfare");
      expect(prepared.document.biographyReviews ?? []).toEqual([]);
    },
  );
  it("puts a substantial normalized career biography in the main saved input and resumes it unchanged", async () => {
    const staff = await actor(),
      handoff = source();
    const adapter = createTmdbAdapter(
      {
        accessToken: "fixture-token",
        http: { maxAttempts: 1, requestsPerSecond: 100 },
      },
      {
        fetch: (url) => {
          const id = Number(
            new URL(url instanceof Request ? url.url : url).pathname
              .split("/")
              .at(-1),
          );
          return Promise.resolve(
            Response.json({
              id,
              name: `Person ${id}`,
              biography: `Person ${id} is an actor and director who works in film and television. They studied acting and filmmaking at a film school before pursuing a career in independent cinema. Their career includes work in independent films and television dramas. They played a detective in First Film and a king in Second Film, for which they received a Filmfare Award.`,
              combined_credits: {
                cast: ["First Film", "Second Film"].map((title, index) => ({
                  id: index + 1,
                  title,
                  media_type: "movie",
                  release_date: `201${index}-01-01`,
                })),
                crew: [],
              },
            }),
          );
        },
      },
    );
    const service = createEditorialService({
      requireStaff: () => Promise.resolve(staff),
      repository,
      fetchPerson: (id, signal) =>
        adapter.getPerson(id, { careerCredits: true, signal }),
      rateLimit: () =>
        Promise.resolve({ allowed: true, remaining: 30, retryAfterSeconds: 0 }),
    });
    const { draft } = await service.create(handoff, randomUUID());
    const resumed = await repository.get(staff, draft.id);
    for (const proposal of draft.document.biographies!) {
      expect(proposal.text).toContain("studied acting and filmmaking");
      expect(proposal.text).toContain("First Film");
      expect(proposal.text).toContain("Second Film");
      expect(proposal.text).not.toMatch(/\b(?:detective|king|Filmfare)\b/);
      expect(proposal.text!.split(/\s+/).length).toBeGreaterThanOrEqual(45);
      expect(
        materializeEditorial(resumed.document).people.find(
          (person) => person.identity.id === proposal.identity.id,
        )?.biography,
      ).toMatchObject({ value: proposal.text });
    }
    expect(resumed.document.biographies).toEqual(draft.document.biographies);
    expect(resumed.document.biographyReviews ?? []).toEqual([]);
    expect(resumed.document.source).toEqual(handoff.candidate);
  });
  it.each(["generated", "manual", "accepted"] as const)(
    "updates old generated prose without replacing %s editorial decisions",
    async (mode) => {
      const staff = await actor(),
        input = source(),
        person = input.candidate.people[0]!;
      const raw = `${person.name} is an Indian actor. He played a historical figure in First Film and a gangster in Second Film. He won a Filmfare Award.`;
      person.biography = {
        state: "known",
        value: raw,
        certainty: "PROVIDED",
        provenance: person.provenance,
        evidence: ["TMDB_PERSON"],
      };
      person.detailStatus = "AVAILABLE";
      const fetchPerson = vi.fn((id: string) => {
        const p = details(id);
        p.biography = editorialField(
          id === person.identity.id ? raw : `${p.name} is an actor.`,
          p.provenance,
        );
        return Promise.resolve({
          ...p,
          careerCredits: editorialField(
            ["First Film", "Second Film"].map((title, index) => ({
              personIdentity: p.identity,
              titleIdentity: {
                provider: "TMDB" as const,
                entity: "movie" as const,
                id: String(index + 1),
              },
              title,
              type: "CAST" as const,
              job: null,
              characterName: "historical figure",
              releaseDate: `201${index}-01-01`,
              provenance: p.provenance,
            })),
            p.provenance,
          ),
        });
      });
      let { draft } = await repository.create(staff, input, randomUUID());
      draft = await repository.biographies(
        staff,
        draft.id,
        draft.revision,
        fetchPerson,
        randomUUID(),
      );
      const key = person.identity.id;
      const prepared = draft.document.biographies!.find(
        (row) => row.identity.id === key,
      )!;
      expect(prepared.text).not.toMatch(
        /historical figure|gangster|Filmfare|award/,
      );
      expect(
        draft.document.edits.changes.people?.find(
          (row) => row.identity.id === key,
        )?.biography,
      ).toMatchObject({ value: prepared.text });
      const legacy = structuredClone(draft.document),
        old = legacy.biographies!.find((row) => row.identity.id === key)!;
      old.rulesVersion = 2;
      old.text = raw;
      const working = legacy.edits.changes.people!.find(
        (row) => row.identity.id === key,
      )!;
      working.biography = {
        state: "known",
        value: raw,
        certainty: "PROVIDED",
        provenance: person.provenance,
        evidence: [mode === "manual" ? "EDITORIAL_EDIT" : "BIOGRAPHY_INPUT"],
      };
      if (mode === "accepted")
        legacy.biographyReviews = [
          {
            identity: person.identity,
            proposalId: old.id,
            method: old.method,
            decision: "ACCEPTED",
            text: raw,
          },
        ];
      await db.editorialImportDraft.update({
        where: { id: draft.id },
        data: {
          data: JSON.parse(JSON.stringify(legacy)) as Prisma.InputJsonValue,
          revision: { increment: 1 },
        },
      });
      const before = await repository.get(staff, draft.id);
      expect(
        materializeEditorial(before.document).people.find(
          (row) => row.identity.id === key,
        )?.biography,
      ).toMatchObject({ value: raw });
      const updated = await repository.biographies(
        staff,
        draft.id,
        before.revision,
        fetchPerson,
        randomUUID(),
      );
      const text = materializeEditorial(updated.document).people.find(
        (row) => row.identity.id === key,
      )!.biography;
      if (mode === "generated") {
        expect(text.state === "known" && text.value).toBe(prepared.text);
        expect(
          updated.document.biographies!.find((row) => row.identity.id === key)
            ?.rulesVersion,
        ).toBe(BIOGRAPHY_RULES_VERSION);
      } else expect(text).toMatchObject({ value: raw });
      expect(updated.document.source).toEqual(input.candidate);
    },
  );
  it("prepares only featured people once across cast and crew during durable generation, then accepts and resumes", async () => {
    const staff = await actor(),
      handoff = source(),
      fetchPerson = vi.fn((id: string) => Promise.resolve(details(id)));
    const service = createEditorialService({
      requireStaff: () => Promise.resolve(staff),
      repository,
      fetchPerson,
      rateLimit: () =>
        Promise.resolve({
          allowed: true,
          remaining: 30,
          retryAfterSeconds: 0,
        }),
    });
    let { draft } = await service.create(handoff, randomUUID());
    expect(fetchPerson).toHaveBeenCalledTimes(2);
    expect(draft.document.biographies).toHaveLength(2);
    expect(draft.document.source).toEqual(handoff.candidate);
    const proposal = draft.document.biographies![0]!;
    expect(
      acceptedEditorialSubmission(draft.document).candidate.people.every(
        (p) => p.biography.state === "missing",
      ),
    ).toBe(true);
    draft = await service.biography(
      {
        action: "biography",
        id: draft.id,
        revision: draft.revision,
        identity: proposal.identity,
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    let resumed = await repository.get(staff, draft.id);
    expect(resumed.document.biographyReviews?.[0]).toMatchObject({
      proposalId: proposal.id,
      decision: "ACCEPTED",
      text: proposal.text,
    });
    expect(
      acceptedEditorialSubmission(resumed.document).candidate.people.find(
        (p) => p.identity.id === proposal.identity.id,
      )?.biography,
    ).toMatchObject({ value: proposal.text });
    const person = materializeEditorial(resumed.document).people.find(
      (p) => p.identity.id === proposal.identity.id,
    )!;
    resumed = await repository.save(
      staff,
      {
        id: draft.id,
        revision: resumed.revision,
        currentStep: 5,
        edits: {
          ...resumed.document.edits,
          changes: {
            ...resumed.document.edits.changes,
            people: [
              {
                ...person,
                biography: editorialField(
                  "My reviewed professional biography.",
                  person.provenance,
                ),
              },
            ],
          },
        },
      },
      randomUUID(),
    );
    const refreshed = await repository.person(
      staff,
      draft.id,
      resumed.revision,
      person.identity,
      () => Promise.resolve(details(person.identity.id)),
      randomUUID(),
    );
    expect(
      materializeEditorial(
        (await repository.get(staff, draft.id)).document,
      ).people.find((p) => p.identity.id === person.identity.id)?.biography,
    ).toMatchObject({ value: "My reviewed professional biography." });
    const reused = await service.create(handoff, randomUUID());
    expect(reused.reused).toBe(true);
    expect(reused.draft.revision).toBe(refreshed.revision);
    expect(fetchPerson).toHaveBeenCalledTimes(2);
    const personIds = handoff.candidate.people.map(
      ({ identity }) => identity.id,
    );
    expect(
      await db.person.count({
        where: {
          OR: [
            { name: { in: personIds.map((id) => details(id).name) } },
            {
              mappings: {
                some: { provider: "TMDB", providerPersonId: { in: personIds } },
              },
            },
          ],
        },
      }),
    ).toBe(0);
    expect(
      await db.title.count({
        where: fixtureTitleWhere(handoff.candidate.title),
      }),
    ).toBe(0);
    const audit = await db.adminAuditEvent.findMany({
      where: { targetId: draft.id },
    });
    expect(
      audit.some((row) => row.action === "catalogue.draft.biography_reviewed"),
    ).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(
      "My reviewed professional biography",
    );
  });
  it("reuses protected exact-mapped catalogue biography without provider requests or canonical writes", async () => {
    const staff = await actor(),
      handoff = source(),
      identity = handoff.candidate.people[0]!.identity;
    const existing = await db.person.create({
      data: {
        name: "Catalogue Name",
        biography: "Protected shared professional biography.",
        mappings: {
          create: { provider: "TMDB", providerPersonId: identity.id },
        },
      },
    });
    const { draft } = await repository.create(staff, handoff, randomUUID());
    const fetch = vi.fn((id: string) => Promise.resolve(details(id)));
    const prepared = await repository.biographies(
      staff,
      draft.id,
      draft.revision,
      fetch,
      randomUUID(),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.every(([id]) => id !== identity.id)).toBe(true);
    const reused = prepared.document.biographies!.find(
      (p) => p.identity.id === identity.id,
    )!;
    expect(reused).toMatchObject({
      method: "CATALOGUE",
      canonicalPersonId: existing.id,
      text: existing.biography,
    });
    expect(
      acceptedEditorialSubmission(prepared.document).candidate.people.find(
        (p) => p.identity.id === identity.id,
      )?.biography,
    ).toMatchObject({ state: "known", value: existing.biography });
    expect(prepared.document.biographyReviews).toBeUndefined();
    expect(await db.person.findUnique({ where: { id: existing.id } })).toEqual(
      existing,
    );
  });
  it("ignores mismatched provider people, preserves explicit empty choices and never clears manual biography", async () => {
    const staff = await actor(),
      handoff = source(),
      { draft } = await repository.create(staff, handoff, randomUUID());
    const person = handoff.candidate.people[0]!;
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: 0,
        currentStep: 5,
        edits: {
          ...draft.document.edits,
          featuredCast: [],
          changes: {
            people: [
              {
                ...person,
                biography: editorialField(
                  "Manual text before preparation.",
                  person.provenance,
                ),
              },
            ],
          },
        },
      },
      randomUUID(),
    );
    const prepared = await repository.biographies(
      staff,
      draft.id,
      saved.revision,
      () => Promise.resolve(details("999")),
      randomUUID(),
    );
    expect(
      materializeEditorial(prepared.document).people[0]?.biography,
    ).toMatchObject({ value: "Manual text before preparation." });
    expect(prepared.document.edits.featuredCast).toEqual([]);
    expect(
      prepared.document.biographies!.every((row) =>
        row.warnings.join(" ").includes("identity mismatch"),
      ),
    ).toBe(true);
    expect(JSON.stringify(prepared.document.personDetails)).not.toContain(
      '"id":"999"',
    );
    const proposal = prepared.document.biographies!.find(
      (row) => row.identity.id === person.identity.id,
    )!;
    const accepted = await repository.biography(
      staff,
      {
        id: draft.id,
        revision: prepared.revision,
        identity: proposal.identity,
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(
      accepted.document.biographyReviews?.find(
        (row) => row.identity.id === person.identity.id,
      )?.text,
    ).toBe("Manual text before preparation.");
    const rejected = await repository.biography(
      staff,
      {
        id: draft.id,
        revision: accepted.revision,
        identity: accepted.document.biographies![1]!.identity,
        decision: "REJECTED",
      },
      randomUUID(),
    );
    expect(rejected.document.biographyReviews).toHaveLength(2);
  });
  it("enforces ownership, current featured membership, persisted proposal identity and optimistic concurrency", async () => {
    const staff = await actor(),
      { draft } = await repository.create(staff, source(), randomUUID());
    await expect(
      repository.biographies(
        await actor(),
        draft.id,
        0,
        (id) => Promise.resolve(details(id)),
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const attempts = await Promise.allSettled(
      [1, 2].map(() =>
        repository.biographies(
          staff,
          draft.id,
          0,
          (id) => Promise.resolve(details(id)),
          randomUUID(),
        ),
      ),
    );
    expect(
      attempts.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      attempts.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "CONFLICT" } });
    const latest = await repository.get(staff, draft.id),
      proposal = latest.document.biographies![0]!;
    await expect(
      repository.biography(
        staff,
        {
          id: draft.id,
          revision: latest.revision,
          identity: proposal.identity,
          decision: "ACCEPTED",
        },
        "x".repeat(1000),
      ),
    ).rejects.toThrow();
    expect((await repository.get(staff, draft.id)).revision).toBe(
      latest.revision,
    );
    expect(
      (await repository.get(staff, draft.id)).document.biographyReviews,
    ).toBeUndefined();
    await expect(
      repository.biography(
        staff,
        {
          id: draft.id,
          revision: 0,
          identity: proposal.identity,
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      repository.biography(
        staff,
        {
          id: draft.id,
          revision: latest.revision,
          identity: { provider: "TMDB", entity: "person", id: "9999999999" },
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const removed = await repository.save(
      staff,
      {
        id: draft.id,
        revision: latest.revision,
        currentStep: 5,
        edits: { ...latest.document.edits, featuredCast: [], featuredCrew: [] },
      },
      randomUUID(),
    );
    await expect(
      repository.biography(
        staff,
        {
          id: draft.id,
          revision: removed.revision,
          identity: proposal.identity,
          decision: "ACCEPTED",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      await db.adminAuditEvent.count({
        where: {
          targetId: draft.id,
          action: "catalogue.draft.biographies_prepared",
        },
      }),
    ).toBe(1);
  });
  it("saves and resumes explicitly cleared biographies even when provider preparation fails", async () => {
    const staff = await actor(),
      { draft } = await repository.create(staff, source(), randomUUID()),
      person = draft.document.source.people[0]!;
    const saved = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: editPersonBiography(draft.document.edits, person, ""),
      },
      randomUUID(),
    );
    const prepared = await repository.biographies(
      staff,
      draft.id,
      saved.revision,
      () => Promise.reject(Error("private provider failure")),
      randomUUID(),
    );
    const resumed = await repository.get(staff, draft.id);
    expect(resumed.revision).toBe(prepared.revision);
    expect(resumed.document.edits.clearedBiographies).toEqual([
      person.identity,
    ]);
    expect(
      materializeEditorial(resumed.document).people[0]!.biography.state,
    ).toBe("missing");
    expect(
      acceptedEditorialSubmission(resumed.document).candidate.people[0]!
        .biography.state,
    ).toBe("missing");
    expect(JSON.stringify(resumed.document.biographies)).not.toContain(
      "private provider failure",
    );
    expect(
      resumed.document.biographies!.every((row) =>
        row.warnings.join(" ").includes("Provider details unavailable"),
      ),
    ).toBe(true);
  });
  it("saves edited biography inputs independently and gates final handoff on accepting the current text", async () => {
    const staff = await actor(),
      handoff = source();
    const service = createEditorialService({
      requireStaff: () => Promise.resolve(staff),
      repository,
      fetchPerson: (id) => Promise.resolve(details(id)),
      rateLimit: () =>
        Promise.resolve({ allowed: true, remaining: 30, retryAfterSeconds: 0 }),
    });
    let { draft } = await repository.create(staff, handoff, randomUUID());
    const person = draft.document.source.people[0]!;
    draft = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: editPersonBiography(
          draft.document.edits,
          person,
          "An edited working biography.",
        ),
      },
      randomUUID(),
    );
    expect(
      (
        await repository.get(staff, draft.id)
      ).document.edits.changes.people?.find(
        (p) => p.identity.id === person.identity.id,
      )?.biography,
    ).toMatchObject({ value: "An edited working biography." });
    let reviewed = await service.review(
      { action: "review", id: draft.id, revision: draft.revision },
      randomUUID(),
    );
    expect(
      reviewed.review.errors.some(
        (error) => error.code === "FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED",
      ),
    ).toBe(true);
    await expect(
      service.accepted(draft.id, reviewed.draft.revision, randomUUID()),
    ).rejects.toMatchObject({ code: "NOT_READY" });
    draft = await service.biography(
      {
        action: "biography",
        id: draft.id,
        revision: reviewed.draft.revision,
        identity: person.identity,
        decision: "ACCEPTED",
      },
      randomUUID(),
    );
    expect(
      draft.document.biographyReviews?.find(
        (row) => row.identity.id === person.identity.id,
      ),
    ).toMatchObject({
      method: "MANUAL",
      proposalId: null,
      text: "An edited working biography.",
    });
    expect(
      acceptedEditorialSubmission(draft.document).candidate.people.find(
        (row) => row.identity.id === person.identity.id,
      )?.biography,
    ).toMatchObject({ value: "An edited working biography." });
    draft = await repository.save(
      staff,
      {
        id: draft.id,
        revision: draft.revision,
        currentStep: 5,
        edits: editPersonBiography(
          draft.document.edits,
          person,
          "Changed after acceptance.",
        ),
      },
      randomUUID(),
    );
    reviewed = await service.review(
      { action: "review", id: draft.id, revision: draft.revision },
      randomUUID(),
    );
    expect(reviewed.review.errors).toContainEqual({
      code: "FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED",
      path: "people.0.biography",
    });
    expect(
      acceptedEditorialSubmission(
        reviewed.draft.document,
      ).candidate.people.find((row) => row.identity.id === person.identity.id)
        ?.biography.state,
    ).toBe("missing");
  });
});

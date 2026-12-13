import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  createTaxonomyRepository,
  readTaxonomy,
  checkDraftTaxonomy,
  resolveCanonicalTaxonomy,
} from "./repository.ts";
import { createTaxonomyService } from "./service.ts";
import { GENRES, DISCOVERY_KEYWORDS } from "./bootstrap.ts";
import { TaxonomyError } from "./contracts.ts";
import { emptyTaxonomySelection, type TaxonomyTerm } from "./index.ts";
import { staffFixture } from "../fixtures.ts";
import { handoff } from "../editorial/fixtures.ts";
import { createEditorialRepository } from "../editorial/repository.ts";
import { acceptedEditorialSubmission } from "../editorial/document.ts";
import { reviewEditorialDocument } from "../editorial/service.ts";
import type { StaffRole } from "@townhawll/db";
const enabled = process.env.TOWNHAWLL_DB_INTEGRATION === "1";
if (enabled) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.pathname.endsWith("_test")
  )
    throw new Error("Use a disposable local *_test database.");
}
let db: typeof import("@townhawll/db").db,
  repo: ReturnType<typeof createTaxonomyRepository>,
  admin: ReturnType<typeof staffFixture>;
const reason = "Reviewed taxonomy maintenance";
const fields = (name: string) => ({
  name,
  definition: "A carefully defined category.",
  aliases: [] as string[],
  mediaTypes: ["MOVIE", "SERIES", "GAME"] as ("MOVIE" | "SERIES" | "GAME")[],
  group: "THEME" as const,
});
async function actor(roles: StaffRole[] = ["ADMIN"]) {
  const u = await db.user.create({
    data: {
      email: `taxonomy-${randomUUID()}@example.test`,
      emailVerified: new Date(),
      staffRoleAssignments: { create: roles.map((role) => ({ role })) },
    },
  });
  return staffFixture(u.id, roles);
}
async function create(
  kind: "genres" | "keywords" = "keywords",
  extra: Partial<ReturnType<typeof fields>> = {},
) {
  const slug = `test-${randomUUID()}`,
    f = { ...fields(slug), ...extra };
  const result = await repo.mutate(
    admin,
    {
      action: "create",
      kind,
      slug,
      fields: { ...f, group: kind === "genres" ? null : f.group },
      reason,
    },
    randomUUID(),
  );
  return (await readTaxonomy(db)).terms.find(
    (t) => t.databaseId === result.id,
  )!;
}
const editFields = (t: TaxonomyTerm) => ({
  name: t.name,
  definition: t.definition,
  aliases: [...t.aliases],
  mediaTypes: [...t.mediaTypes],
  group: t.group,
});
const update = (
  t: TaxonomyTerm,
  patch: Partial<ReturnType<typeof editFields>> = {},
) =>
  repo.mutate(
    admin,
    {
      action: "update",
      kind: t.id.startsWith("genres:") ? "genres" : "keywords",
      id: t.databaseId,
      revision: t.revision,
      fields: { ...editFields(t), ...patch },
      reason,
      confirmImpact: true,
    },
    randomUUID(),
  );
async function fresh(t: TaxonomyTerm) {
  return (await readTaxonomy(db)).terms.find(
    (r) => r.databaseId === t.databaseId,
  )!;
}
describe.skipIf(!enabled)(
  "database-authoritative taxonomy and audit guarantees",
  () => {
    beforeAll(async () => {
      ({ db } = await import("@townhawll/db"));
      await db.$connect();
      repo = createTaxonomyRepository(db);
      admin = await actor();
    });
    afterAll(async () => {
      await db?.$disconnect();
    });
    it("migrates the complete initial vocabulary with stable PK mappings and no excluded active terms", async () => {
      const snapshot = await readTaxonomy(db);
      for (const term of [...GENRES, ...DISCOVERY_KEYWORDS])
        expect(snapshot.terms.find((t) => t.id === term.id)).toMatchObject({
          slug: term.slug,
          name: term.name,
          aliases: term.aliases,
          status: "ACTIVE",
        });
      expect(
        snapshot.terms.filter((t) => GENRES.some((b) => b.id === t.id)),
      ).toHaveLength(34);
      expect(
        snapshot.terms.filter((t) =>
          DISCOVERY_KEYWORDS.some((b) => b.id === t.id),
        ),
      ).toHaveLength(105);
      expect(
        snapshot.terms.some(
          (t) =>
            ["keywords:betrayal", "keywords:class-conflict"].includes(t.id) &&
            t.status === "ACTIVE",
        ),
      ).toBe(false);
    });
    it("creates a new runtime keyword and audit without deploying or changing bootstrap counts", async () => {
      const t = await create();
      expect(t.status).toBe("ACTIVE");
      expect(DISCOVERY_KEYWORDS).toHaveLength(105);
      expect(
        await db.adminAuditEvent.findFirst({
          where: {
            targetId: t.databaseId,
            action: "catalogue.taxonomy.created",
          },
        }),
      ).toMatchObject({
        actorId: admin.userId,
        result: "SUCCESS",
        changes: { taxonomyName: { before: null, after: t.name } },
      });
      await db.$transaction(async (tx) => {
        expect(
          await resolveCanonicalTaxonomy(
            tx,
            {
              ...emptyTaxonomySelection(),
              keywordIds: [t.id as `keywords:${string}`],
            },
            "MOVIE",
          ),
        ).toEqual({ genreIds: [], keywordIds: [t.databaseId] });
      });
    });
    it("renames/edits definitions and groups without changing identity or overwriting admin changes from bootstrap", async () => {
      const t = await create(),
        version = (await readTaxonomy(db)).version;
      await update(t, {
        name: `Renamed ${t.slug}`,
        definition: "Changed interpretation with explicit guidance.",
        group: "TONE_MOOD",
      });
      const after = await fresh(t);
      expect(after.id).toBe(t.id);
      expect(after.databaseId).toBe(t.databaseId);
      expect(after.slug).toBe(t.slug);
      expect(after.group).toBe("TONE_MOOD");
      expect((await readTaxonomy(db)).version).not.toBe(version);
      const audit = await db.adminAuditEvent.findFirstOrThrow({
        where: { targetId: t.databaseId, action: "catalogue.taxonomy.updated" },
      });
      expect(audit.changes).toMatchObject({
        taxonomyDefinition: { before: t.definition, after: after.definition },
        taxonomyGroup: { before: "THEME", after: "TONE_MOOD" },
      });
      await expect(
        db.keyword.update({
          where: { id: t.databaseId },
          data: { slug: "forged-identity", revision: { increment: 1 } },
        }),
      ).rejects.toThrow();
    });
    it("does not create activity or increment revisions for unchanged metadata", async () => {
      const term = await create();
      expect(await update(term)).toMatchObject({
        id: term.databaseId,
        unchanged: true,
      });
      expect((await fresh(term)).revision).toBe(term.revision);
      expect(
        await db.adminAuditEvent.count({
          where: {
            targetId: term.databaseId,
            action: "catalogue.taxonomy.updated",
          },
        }),
      ).toBe(0);
    });
    it("requires a new merge preview after title usage changes", async () => {
      const source = await create(),
        destination = await create(),
        preview = await repo.previewMerge(
          "keywords",
          source.databaseId,
          destination.databaseId,
        );
      await db.title.create({
        data: {
          type: "MOVIE",
          title: "Changed merge impact",
          slug: `impact-${randomUUID()}`,
          keywords: { create: { keywordId: source.databaseId } },
        },
      });
      await expect(
        repo.mutate(
          admin,
          {
            action: "merge",
            kind: "keywords",
            id: source.databaseId,
            revision: source.revision,
            destinationId: destination.databaseId,
            destinationRevision: destination.revision,
            impactVersion: preview.impactVersion,
            reason,
            confirmed: true,
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await fresh(source)).status).toBe("ACTIVE");
    });
    it("merges genres using the same atomic service without affecting keywords", async () => {
      const source = await create("genres"),
        destination = await create("genres"),
        keyword = await create("keywords"),
        title = await db.title.create({
          data: {
            type: "MOVIE",
            title: "Genre merge fixture",
            slug: `genre-merge-${randomUUID()}`,
            genres: {
              create: [
                { genreId: source.databaseId },
                { genreId: destination.databaseId },
              ],
            },
            keywords: { create: { keywordId: keyword.databaseId } },
          },
        });
      const preview = await repo.previewMerge(
        "genres",
        source.databaseId,
        destination.databaseId,
      );
      await repo.mutate(
        admin,
        {
          action: "merge",
          kind: "genres",
          id: source.databaseId,
          revision: source.revision,
          destinationId: destination.databaseId,
          destinationRevision: destination.revision,
          impactVersion: preview.impactVersion,
          reason,
          confirmed: true,
        },
        randomUUID(),
      );
      expect(await db.titleGenre.count({ where: { titleId: title.id } })).toBe(
        1,
      );
      expect(await fresh(keyword)).toEqual(keyword);
      expect(
        await db.titleKeyword.findMany({
          where: { titleId: title.id },
          select: { keywordId: true },
        }),
      ).toEqual([{ keywordId: keyword.databaseId }]);
      expect((await fresh(source)).mergedIntoId).toBe(destination.databaseId);
    });
    it("serializes concurrent edits and prevents name/alias collisions", async () => {
      const a = await create(),
        b = await create(),
        alias = `unique-${randomUUID()}`;
      const races = await Promise.allSettled([
        update(a, { aliases: [alias] }),
        update(b, { name: alias }),
      ]);
      expect(races.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const current = await fresh(a);
      const edits = await Promise.allSettled([
        update(current, { definition: "Revision winner alpha" }),
        update(current, { definition: "Revision winner beta" }),
      ]);
      expect(edits.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(edits.filter((r) => r.status === "rejected")).toHaveLength(1);
    });
    it("retains retired draft references, blocks new selections, audits restoration and keeps normal saves usable", async () => {
      const t = await create(),
        editor = await actor(["CONTENT_EDITOR"]),
        drafts = createEditorialRepository(db),
        { draft } = await drafts.create(
          editor,
          handoff(
            "MOVIE",
            String(Math.floor(Math.random() * 1000000000) + 1000000),
          ),
          randomUUID(),
        );
      const edits = {
        ...draft.document.edits,
        canonicalTaxonomy: {
          ...emptyTaxonomySelection(),
          keywordIds: [t.id as `keywords:${string}`],
        },
      };
      const saved = await drafts.save(
        editor,
        { id: draft.id, revision: draft.revision, currentStep: 3, edits },
        randomUUID(),
      );
      const event = await db.adminAuditEvent.findFirstOrThrow({
        where: { targetId: draft.id, action: "catalogue.draft.saved" },
      });
      expect(event.changes).toMatchObject({
        keywordIds: { before: [], after: [t.id] },
      });
      await repo.mutate(
        admin,
        {
          action: "retire",
          kind: "keywords",
          id: t.databaseId,
          revision: t.revision,
          reason,
          confirmed: true,
        },
        randomUUID(),
      );
      const reopened = await drafts.get(editor, draft.id);
      expect(
        acceptedEditorialSubmission(reopened.document).canonicalTaxonomy
          .keywordIds,
      ).toEqual([t.id]);
      const snapshot = await readTaxonomy(db);
      expect(() =>
        checkDraftTaxonomy(
          edits.canonicalTaxonomy,
          emptyTaxonomySelection(),
          "MOVIE",
          snapshot,
        ),
      ).toThrow(TaxonomyError);
      expect(
        reviewEditorialDocument(
          reopened.document,
          { exact: [], possible: [], truncated: false },
          snapshot,
        ).errors.some((e) => e.code === "TAXONOMY_UNAVAILABLE"),
      ).toBe(true);
      await expect(
        drafts.save(
          editor,
          { id: draft.id, revision: saved.revision, currentStep: 4, edits },
          randomUUID(),
        ),
      ).resolves.toMatchObject({ currentStep: 4 });
      const retired = await fresh(t);
      await repo.mutate(
        admin,
        {
          action: "restore",
          kind: "keywords",
          id: t.databaseId,
          revision: retired.revision,
          reason,
          confirmed: true,
        },
        randomUUID(),
      );
      expect((await fresh(t)).status).toBe("ACTIVE");
      expect(
        await db.adminAuditEvent.count({
          where: {
            targetId: t.databaseId,
            action: {
              in: ["catalogue.taxonomy.retired", "catalogue.taxonomy.restored"],
            },
          },
        }),
      ).toBe(2);
    });
    it("rejects applicability narrowing with references and safely invalidates draft reviews on definition edits", async () => {
      const t = await create(),
        editor = await actor(["CONTENT_EDITOR"]),
        drafts = createEditorialRepository(db),
        { draft } = await drafts.create(
          editor,
          handoff(
            "MOVIE",
            String(Math.floor(Math.random() * 1000000000) + 1000000),
          ),
          randomUUID(),
        );
      const saved = await drafts.save(
        editor,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 3,
          edits: {
            ...draft.document.edits,
            canonicalTaxonomy: {
              ...emptyTaxonomySelection(),
              keywordIds: [t.id as `keywords:${string}`],
            },
          },
        },
        randomUUID(),
      );
      await expect(update(t, { mediaTypes: ["GAME"] })).rejects.toMatchObject({
        code: "REFERENCED",
      });
      await update(t, { definition: "A meaning changed after impact review." });
      const reopened = await drafts.get(editor, draft.id);
      expect(reopened.revision).toBe(saved.revision + 1);
      expect(reopened.status).toBe("WORKING");
      expect(reopened.document.edits).toEqual(saved.document.edits);
      await expect(
        drafts.save(
          editor,
          {
            id: draft.id,
            revision: saved.revision,
            currentStep: 3,
            edits: saved.document.edits,
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });
    it("rejects protected keywords and unsafe applicability changes", async () => {
      for (const slug of ["betrayal", "class-conflict"])
        await expect(
          repo.mutate(
            admin,
            {
              action: "create",
              kind: "keywords",
              slug,
              fields: fields(slug),
              reason,
            },
            randomUUID(),
          ),
        ).rejects.toThrow();
      const mini = (await readTaxonomy(db)).terms.find(
        (t) => t.id === "keywords:miniseries",
      )!;
      await expect(
        update(mini, { mediaTypes: ["MOVIE", "SERIES"] }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    });
    it("merges equivalent terms transactionally, deduplicating associations and only changing relevant draft selections", async () => {
      const source = await create(),
        destination = await create(),
        other = await create(),
        title = await db.title.create({
          data: {
            type: "MOVIE",
            title: "Merge fixture",
            slug: `merge-${randomUUID()}`,
            keywords: {
              create: [
                { keywordId: source.databaseId },
                { keywordId: destination.databaseId },
                { keywordId: other.databaseId },
              ],
            },
          },
        });
      const editor = await actor(["CONTENT_EDITOR"]),
        drafts = createEditorialRepository(db),
        { draft } = await drafts.create(
          editor,
          handoff(
            "MOVIE",
            String(Math.floor(Math.random() * 1000000000) + 1000000),
          ),
          randomUUID(),
        );
      const saved = await drafts.save(
        editor,
        {
          id: draft.id,
          revision: draft.revision,
          currentStep: 3,
          edits: {
            ...draft.document.edits,
            canonicalTaxonomy: {
              ...emptyTaxonomySelection(),
              keywordIds: [
                source.id,
                destination.id,
                other.id,
              ] as `keywords:${string}`[],
            },
          },
        },
        randomUUID(),
      );
      expect(
        await repo.previewMerge(
          "keywords",
          source.databaseId,
          destination.databaseId,
        ),
      ).toMatchObject({
        titleAssociations: 1,
        duplicateAssociations: 1,
        drafts: 1,
      });
      const result = await repo.mutate(
        admin,
        {
          action: "merge",
          kind: "keywords",
          id: source.databaseId,
          revision: source.revision,
          destinationId: destination.databaseId,
          destinationRevision: destination.revision,
          impactVersion: (
            await repo.previewMerge(
              "keywords",
              source.databaseId,
              destination.databaseId,
            )
          ).impactVersion,
          reason,
          confirmed: true,
        },
        randomUUID(),
      );
      expect("operationId" in result).toBe(true);
      expect(
        await db.titleKeyword.count({ where: { titleId: title.id } }),
      ).toBe(2);
      expect((await fresh(source)).status).toBe("RETIRED");
      const reopened = await drafts.get(editor, draft.id);
      expect(reopened.revision).toBe(saved.revision + 1);
      expect(reopened.document.source).toEqual(saved.document.source);
      expect(reopened.document.edits.canonical).toEqual(
        saved.document.edits.canonical,
      );
      expect(reopened.document.edits.canonicalTaxonomy?.keywordIds).toEqual([
        destination.id,
        other.id,
      ]);
      expect(
        (
          await db.adminAuditEvent.findFirstOrThrow({
            where: {
              targetId: source.databaseId,
              action: "catalogue.taxonomy.merged",
            },
          })
        ).changes,
      ).toMatchObject({ taxonomyMerge: { titleAssociations: 1, drafts: 1 } });
    });
    it("rolls back mutations and merge transfers when audit insertion fails", async () => {
      const failing = createTaxonomyRepository(db, () =>
          Promise.reject(new Error("Injected audit failure")),
        ),
        t = await create();
      await expect(
        failing.mutate(
          admin,
          {
            action: "update",
            kind: "keywords",
            id: t.databaseId,
            revision: t.revision,
            fields: { ...editFields(t), name: "Must roll back " + t.slug },
            reason,
            confirmImpact: true,
          },
          randomUUID(),
        ),
      ).rejects.toThrow("Injected audit failure");
      expect((await fresh(t)).name).toBe(t.name);
      expect((await fresh(t)).revision).toBe(t.revision);
      const destination = await create(),
        title = await db.title.create({
          data: {
            type: "MOVIE",
            title: "Rollback fixture",
            slug: `rollback-${randomUUID()}`,
            keywords: { create: { keywordId: t.databaseId } },
          },
        });
      await expect(
        failing.mutate(
          admin,
          {
            action: "merge",
            kind: "keywords",
            id: t.databaseId,
            revision: t.revision,
            destinationId: destination.databaseId,
            destinationRevision: destination.revision,
            impactVersion: (
              await repo.previewMerge(
                "keywords",
                t.databaseId,
                destination.databaseId,
              )
            ).impactVersion,
            reason,
            confirmed: true,
          },
          randomUUID(),
        ),
      ).rejects.toThrow();
      expect(
        await db.titleKeyword.findUnique({
          where: {
            titleId_keywordId: { titleId: title.id, keywordId: t.databaseId },
          },
        }),
      ).not.toBeNull();
      expect((await fresh(t)).status).toBe("ACTIVE");
    });
    it("enforces editorial/technical management boundaries and audits denied mutations in the shared service", async () => {
      for (const role of ["CONTENT_EDITOR", "TECHNICAL_ADMIN"] as const) {
        const user = await actor([role]),
          service = createTaxonomyService({
            requireStaff: () => Promise.resolve(user),
            repository: repo,
          });
        await expect(
          service.mutate(
            {
              action: "create",
              kind: "keywords",
              slug: `denied-${randomUUID()}`,
              fields: fields("Denied test"),
              reason,
            },
            randomUUID(),
          ),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(
          await db.adminAuditEvent.count({
            where: {
              actorId: user.userId,
              action: "catalogue.taxonomy.denied",
              result: "DENIED",
            },
          }),
        ).toBe(1);
      }
    });
    it("audits different authorized entrypoints through the same mutation boundary", async () => {
      const dependencies = {
        requireStaff: () => Promise.resolve(admin),
        repository: repo,
        rateLimit: () =>
          Promise.resolve({
            allowed: true,
            remaining: 29,
            retryAfterSeconds: 0,
          }),
      };
      const first = createTaxonomyService(dependencies),
        second = createTaxonomyService(dependencies),
        slug = `entrypoint-${randomUUID()}`;
      const created = await first.mutate(
        {
          action: "create",
          kind: "keywords",
          slug,
          fields: fields(slug),
          reason,
        },
        randomUUID(),
      );
      const term = (await readTaxonomy(db)).terms.find(
        (t) => t.databaseId === created.id,
      )!;
      await second.mutate(
        {
          action: "update",
          kind: "keywords",
          id: term.databaseId,
          revision: term.revision,
          fields: { ...editFields(term), name: `Renamed ${slug}` },
          reason,
          confirmImpact: true,
        },
        randomUUID(),
      );
      expect(
        await db.adminAuditEvent.count({
          where: {
            targetId: term.databaseId,
            action: {
              in: ["catalogue.taxonomy.created", "catalogue.taxonomy.updated"],
            },
          },
        }),
      ).toBe(2);
    });
    it("uses immutable generation snapshots and rejects retired/currently changed vocabulary at acceptance", async () => {
      const service = createTaxonomyService({
          requireStaff: () => Promise.resolve(admin),
          repository: repo,
        }),
        t = await create(),
        snapshot = await service.generationVocabulary("MOVIE"),
        selection = {
          ...emptyTaxonomySelection(),
          keywordIds: [t.id as `keywords:${string}`],
        };
      expect(
        (await service.validateProposal(selection, snapshot, "MOVIE")).issues,
      ).toEqual([]);
      await update(t, { definition: "Updated generation guidance." });
      expect(
        (
          await service.validateProposal(selection, snapshot, "MOVIE")
        ).issues.some((e) => e.code === "TAXONOMY_SNAPSHOT_CHANGED"),
      ).toBe(true);
      expect(snapshot.terms.find((v) => v.id === t.id)?.definition).toBe(
        t.definition,
      );
    });
    it("blocks permanent deletion and new retired canonical associations at the database boundary", async () => {
      const t = await create();
      await expect(
        db.keyword.delete({ where: { id: t.databaseId } }),
      ).rejects.toThrow();
      await repo.mutate(
        admin,
        {
          action: "retire",
          kind: "keywords",
          id: t.databaseId,
          revision: t.revision,
          reason,
          confirmed: true,
        },
        randomUUID(),
      );
      const title = await db.title.create({
        data: {
          type: "MOVIE",
          title: "Retired reference fixture",
          slug: `retired-${randomUUID()}`,
        },
      });
      await expect(
        db.titleKeyword.create({
          data: { titleId: title.id, keywordId: t.databaseId },
        }),
      ).rejects.toThrow();
    });
  },
);

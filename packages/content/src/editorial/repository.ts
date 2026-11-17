import {
  lockTaxonomy,
  readTaxonomy,
  checkDraftTaxonomy,
} from "../taxonomy/repository.ts";
import {
  emptyTaxonomySelection,
  taxonomySelectionIssues,
} from "../taxonomy/index.ts";
import { appendAuditEvent } from "@townhawll/audit/server";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma } from "@townhawll/db";
import {
  providerIdentityKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import {
  candidateFieldSchema,
  releaseDateSchema,
} from "@townhawll/integrations/contracts";
import { originalReleaseYear, titleSlug } from "../title-slugs.ts";
import {
  watchUrlError,
  watchProviderMatchesIdentity,
} from "../watch-availability.ts";
import type { EditorialCandidateHandoff } from "../discovery-contracts.ts";
import { requireImportCreation } from "../authorization.ts";
import {
  editorialDocumentSchema,
  EditorialDraftError,
  type EditorialDraft,
  type EditorialDocument,
  type EditorialDraftSummary,
} from "./contracts.ts";
import {
  initialEditorialDocument,
  validateEditorialEdits,
  editorialField,
  missing,
  withEditorialPerson,
  currentEditorialEdits,
  materializeEditorial,
  values,
} from "./document.ts";

type Database = typeof import("@townhawll/db").db;
type Row = Prisma.EditorialImportDraftGetPayload<Record<string, never>>;
const json = (
  value: EditorialDocument | { version: 1; discarded: true },
  previous?: Row["data"],
) => {
  // Readers may upgrade derived values (e.g. legacy age buckets). Updates must
  // retain the exact server-held source snapshot enforced immutable by PostgreSQL.
  const data =
    previous && typeof previous === "object" && !Array.isArray(previous)
      ? {
          ...value,
          source: previous.source,
          gameSupplement: previous.gameSupplement,
        }
      : value;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > 9 * 1024 * 1024)
    throw new EditorialDraftError("INVALID_INPUT");
  return JSON.parse(serialized) as Prisma.InputJsonValue;
};
function mayEdit(staff: StaffContext, row: Pick<Row, "creatorId" | "status">) {
  requireImportCreation(staff);
  if (
    row.status === "DISCARDED" ||
    !(
      row.creatorId === staff.userId ||
      hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE)
    )
  )
    throw new EditorialDraftError("NOT_FOUND");
}
function view(row: Omit<Row, "data"> & { data: unknown }): EditorialDraft {
  if (row.status === "DISCARDED") throw new EditorialDraftError("NOT_FOUND");
  const parsed = editorialDocumentSchema.safeParse(row.data);
  if (!parsed.success) throw new EditorialDraftError("UNAVAILABLE");
  const edits = currentEditorialEdits(parsed.data);
  return {
    id: row.id,
    creatorId: row.creatorId,
    status:
      row.status === "READY" &&
      edits.canonical.slug !== parsed.data.edits.canonical.slug
        ? "WORKING"
        : row.status,
    revision: row.revision,
    currentStep: row.currentStep,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    document: { ...parsed.data, edits },
  };
}
export function createEditorialRepository(database: Database) {
  async function validateAvailability(document: EditorialDocument) {
    const manual = document.edits.manualWatchProviders ?? [];
    if (!manual.length) return;
    const providers = await database.watchProvider.findMany({
      where: {
        id: { in: [...new Set(manual.map((row) => row.watchProviderId))] },
      },
      select: { id: true, name: true, provider: true, providerId: true },
    });
    const external = values(materializeEditorial(document).watchProviders);
    for (const row of manual) {
      const provider = providers.find(
        (value) => value.id === row.watchProviderId,
      );
      if (
        !provider ||
        watchUrlError(provider.name, row.watchUrl) ||
        external.some(
          (value) =>
            value.regionCode === row.regionCode &&
            value.accessType === row.accessType &&
            watchProviderMatchesIdentity(provider, value.identity),
        )
      )
        throw new EditorialDraftError("INVALID_INPUT");
    }
  }
  async function resolvePeople(
    document: EditorialDocument,
  ): Promise<EditorialDocument> {
    const ids = document.source.people
      .filter((p) => p.identity.provider === "TMDB")
      .map((p) => p.identity.id);
    if (!ids.length) return document;
    const mappings = await database.personProviderMapping.findMany({
      where: { provider: "TMDB", providerPersonId: { in: ids } },
      select: {
        providerPersonId: true,
        person: {
          select: {
            id: true,
            name: true,
            biography: true,
            birthday: true,
            deathday: true,
            placeOfBirth: true,
          },
        },
      },
    });
    const personDetails = document.source.people.map((reference) => {
      const row = mappings.find(
        (mapping) => mapping.providerPersonId === reference.identity.id,
      )?.person;
      const cached = document.personDetails?.find(
        (entry) =>
          providerIdentityKey(entry.person.identity) ===
          providerIdentityKey(reference.identity),
      );
      if (!row)
        return cached && !cached.existingPersonId
          ? cached
          : { person: reference, existingPersonId: null };
      const field = <T>(value: T | null) =>
        value === null
          ? missing
          : {
              ...editorialField(value, reference.provenance),
              evidence: ["TOWNHAWLL_EXISTING_PERSON"],
            };
      return {
        existingPersonId: row.id,
        person: {
          ...reference,
          name: row.name,
          biography: field(row.biography),
          birthday: field(row.birthday?.toISOString().slice(0, 10) ?? null),
          deathday: field(row.deathday?.toISOString().slice(0, 10) ?? null),
          placeOfBirth: field(row.placeOfBirth),
          detailStatus: "AVAILABLE" as const,
        },
      };
    });
    return personDetails.reduce(withEditorialPerson, document);
  }
  async function resolvedView(row: Row): Promise<EditorialDraft> {
    const draft = view(row);
    return { ...draft, document: await resolvePeople(draft.document) };
  }
  async function person(
    staff: StaffContext,
    id: string,
    revision: number,
    identity: ProviderIdentity,
    fetchPerson: (id: string) => Promise<PersonCandidate>,
    requestId: string,
  ) {
    const old = await load(staff, id),
      previous = await resolvedView(old);
    if (old.revision !== revision) throw new EditorialDraftError("CONFLICT");
    const reference = previous.document.source.people.find(
      (p) => providerIdentityKey(p.identity) === providerIdentityKey(identity),
    );
    if (
      !reference ||
      identity.provider !== "TMDB" ||
      identity.entity !== "person"
    )
      throw new EditorialDraftError("INVALID_INPUT");
    let resolved = previous.document.personDetails?.find(
      (entry) =>
        providerIdentityKey(entry.person.identity) ===
        providerIdentityKey(identity),
    ) ?? { person: reference, existingPersonId: null };
    if (!resolved.existingPersonId) {
      const cached = previous.document.personDetails?.find(
        (p) =>
          providerIdentityKey(p.person.identity) ===
          providerIdentityKey(identity),
      );
      const detailed =
        cached?.person.detailStatus === "AVAILABLE"
          ? cached.person
          : reference.detailStatus === "AVAILABLE"
            ? reference
            : await fetchPerson(identity.id);
      if (
        providerIdentityKey(detailed.identity) !== providerIdentityKey(identity)
      )
        throw new EditorialDraftError("INVALID_SOURCE");
      // Enrichment cannot replace the image references on which saved choices depend.
      resolved = {
        existingPersonId: null,
        person: { ...detailed, media: reference.media },
      };
    }
    const document = withEditorialPerson(previous.document, resolved);
    return database.$transaction(async (tx) => {
      const changed = await tx.editorialImportDraft.updateMany({
        where: { id, revision, status: { not: "DISCARDED" } },
        data: {
          data: json(document, old.data),
          status: "WORKING",
          revision: { increment: 1 },
          lastEditorId: staff.userId,
        },
      });
      if (changed.count !== 1) throw new EditorialDraftError("CONFLICT");
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        action: "catalogue.draft.person_resolved",
        targetType: "editorialDraft",
        targetId: id,
        result: "SUCCESS",
        requestId,
        changes: { revision: { before: revision, after: revision + 1 } },
      });
      return view(
        await tx.editorialImportDraft.findUniqueOrThrow({ where: { id } }),
      );
    });
  }
  async function reference(staff: StaffContext, identity: ProviderIdentity) {
    requireImportCreation(staff);
    const row = await database.editorialImportDraft.findFirst({
      where: {
        provider: identity.provider,
        providerEntity: identity.entity,
        providerExternalId: identity.id,
        status: { not: "DISCARDED" },
      },
      select: { id: true, creatorId: true, status: true },
    });
    if (!row) return null;
    try {
      mayEdit(staff, row);
    } catch {
      throw new EditorialDraftError("IN_USE");
    }
    return { id: row.id };
  }
  async function load(staff: StaffContext, id: string) {
    const row = await database.editorialImportDraft.findUnique({
      where: { id },
    });
    if (!row) throw new EditorialDraftError("NOT_FOUND");
    mayEdit(staff, row);
    return row;
  }
  async function active(staff: StaffContext, identity: ProviderIdentity) {
    requireImportCreation(staff);
    const row = await database.editorialImportDraft.findFirst({
      where: {
        provider: identity.provider,
        providerEntity: identity.entity,
        providerExternalId: identity.id,
        status: { not: "DISCARDED" },
      },
    });
    if (!row) return null;
    try {
      mayEdit(staff, row);
    } catch {
      throw new EditorialDraftError("IN_USE");
    }
    return view(row);
  }
  async function create(
    staff: StaffContext,
    handoff: EditorialCandidateHandoff,
    requestId: string,
  ) {
    requireImportCreation(staff);
    const identity = handoff.candidate.title.identity;
    const existing = await active(staff, identity);
    if (existing) return { draft: existing, reused: true };
    const document = await resolvePeople(initialEditorialDocument(handoff));
    if (Buffer.byteLength(JSON.stringify(document)) > 9 * 1024 * 1024)
      throw new EditorialDraftError("INVALID_SOURCE");
    try {
      return await database.$transaction(async (tx) => {
        const row = await tx.editorialImportDraft.create({
          data: {
            creatorId: staff.userId,
            lastEditorId: staff.userId,
            provider: identity.provider,
            providerEntity: identity.entity,
            providerExternalId: identity.id,
            titleType: handoff.candidate.title.type,
            data: json(document),
          },
        });
        await appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          action: "catalogue.draft.created",
          ...(handoff.duplicateResolution
            ? { reason: handoff.duplicateResolution.reason }
            : {}),
          targetType: "editorialDraft",
          targetId: row.id,
          result: "SUCCESS",
          changes: {
            editorialStatus: { before: null, after: "WORKING" },
            revision: { before: null, after: 0 },
            ...(handoff.duplicateResolution
              ? {
                  duplicateFingerprint: {
                    before: null,
                    after: handoff.duplicateResolution.fingerprint,
                  },
                }
              : {}),
          },
          requestId,
        });
        return { draft: view(row), reused: false };
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        const winner = await active(staff, identity);
        if (winner) return { draft: winner, reused: true };
      }
      throw error;
    }
  }
  async function save(
    staff: StaffContext,
    input: {
      id: string;
      revision: number;
      currentStep: number;
      edits: unknown;
    },
    requestId: string,
  ) {
    const old = await load(staff, input.id),
      previous = await resolvedView(old);
    const edits = validateEditorialEdits(previous.document, input.edits),
      document = { ...previous.document, edits };
    await validateAvailability(document);
    return database.$transaction(async (tx) => {
      await lockTaxonomy(tx);
      checkDraftTaxonomy(
        edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
        previous.document.edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
        document.source.title.type,
        await readTaxonomy(tx),
      );
      const changed = await tx.editorialImportDraft.updateMany({
        where: {
          id: old.id,
          revision: input.revision,
          status: { not: "DISCARDED" },
        },
        data: {
          data: json(document, old.data),
          currentStep: input.currentStep,
          status: "WORKING",
          revision: { increment: 1 },
          lastEditorId: staff.userId,
        },
      });
      if (changed.count !== 1) throw new EditorialDraftError("CONFLICT");
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        action: "catalogue.draft.saved",
        targetType: "editorialDraft",
        targetId: old.id,
        result: "SUCCESS",
        requestId,
        changes: {
          ...(JSON.stringify(
            previous.document.edits.canonicalTaxonomy?.genreIds ?? [],
          ) !== JSON.stringify(edits.canonicalTaxonomy?.genreIds ?? [])
            ? {
                genreIds: {
                  before:
                    previous.document.edits.canonicalTaxonomy?.genreIds ?? [],
                  after: edits.canonicalTaxonomy?.genreIds ?? [],
                },
              }
            : {}),
          ...(JSON.stringify(
            previous.document.edits.canonicalTaxonomy?.keywordIds ?? [],
          ) !== JSON.stringify(edits.canonicalTaxonomy?.keywordIds ?? [])
            ? {
                keywordIds: {
                  before:
                    previous.document.edits.canonicalTaxonomy?.keywordIds ?? [],
                  after: edits.canonicalTaxonomy?.keywordIds ?? [],
                },
              }
            : {}),
          revision: { before: input.revision, after: input.revision + 1 },
          currentStep: { before: old.currentStep, after: input.currentStep },
          editorialStatus: { before: old.status, after: "WORKING" },
        },
      });
      return view(
        await tx.editorialImportDraft.findUniqueOrThrow({
          where: { id: old.id },
        }),
      );
    });
  }
  async function transition(
    staff: StaffContext,
    id: string,
    revision: number,
    status: "READY" | "DISCARDED",
    requestId: string,
    reason?: string,
  ) {
    const old = await load(staff, id);
    const document = (await resolvedView(old)).document;
    return database.$transaction(async (tx) => {
      await lockTaxonomy(tx);
      const anime = document.edits.changes.title?.isAnime;
      if (
        status === "READY" &&
        taxonomySelectionIssues(
          document.edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
          document.source.title.type,
          anime?.state === "known" &&
            anime.value === true &&
            anime.certainty === "PROVIDED" &&
            anime.evidence.includes("EDITORIAL_EDIT"),
          (await readTaxonomy(tx)).terms,
        ).length
      )
        throw new EditorialDraftError("INVALID_INPUT");
      const changed = await tx.editorialImportDraft.updateMany({
        where: { id, revision, status: { not: "DISCARDED" } },
        data: {
          status,
          revision: { increment: 1 },
          lastEditorId: staff.userId,
          ...(status === "DISCARDED"
            ? {
                discardedAt: new Date(),
                data: json({ version: 1, discarded: true }),
              }
            : { currentStep: 7, data: json(document, old.data) }),
        },
      });
      if (changed.count !== 1) throw new EditorialDraftError("CONFLICT");
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        action:
          status === "READY"
            ? "catalogue.draft.ready"
            : "catalogue.draft.discarded",
        targetType: "editorialDraft",
        targetId: id,
        result: "SUCCESS",
        requestId,
        ...(reason ? { reason } : {}),
        changes: {
          editorialStatus: { before: old.status, after: status },
          revision: { before: revision, after: revision + 1 },
        },
      });
      return status === "READY"
        ? view(
            await tx.editorialImportDraft.findUniqueOrThrow({ where: { id } }),
          )
        : null;
    });
  }
  async function list(staff: StaffContext): Promise<EditorialDraftSummary[]> {
    requireImportCreation(staff);
    const all = hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE);
    const rows = await database.$queryRaw<
      {
        id: string;
        title: string;
        type: EditorialDraftSummary["type"];
        status: EditorialDraftSummary["status"];
        revision: number;
        currentStep: number;
        updatedAt: Date;
        savedSlug: string;
        release: unknown;
      }[]
    >`SELECT id, COALESCE(NULLIF(data->'edits'->'canonical'->>'title',''), data->'source'->'title'->>'title') AS title, title_type AS type, status, revision, current_step AS "currentStep", updated_at AS "updatedAt", data #>> '{edits,canonical,slug}' AS "savedSlug", COALESCE(data #> '{edits,changes,title,primaryReleaseDate}',data #> '{source,title,primaryReleaseDate}') AS release FROM editorial_import_drafts WHERE status <> 'DISCARDED' AND (creator_id=${staff.userId} OR ${all}) ORDER BY updated_at DESC, id DESC LIMIT 20`;
    return rows.map(({ savedSlug, release, ...row }) => {
      const parsed = candidateFieldSchema(releaseDateSchema).safeParse(release);
      const current = parsed.success
        ? titleSlug(row.title, originalReleaseYear(parsed.data))
        : null;
      return {
        ...row,
        status:
          row.status === "READY" && (!current || current !== savedSlug)
            ? "WORKING"
            : row.status,
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
  return {
    validateAvailability: async (
      staff: StaffContext,
      document: EditorialDocument,
    ) => {
      requireImportCreation(staff);
      validateEditorialEdits(document, document.edits);
      await validateAvailability(document);
    },
    watchProviders: (staff: StaffContext) => {
      requireImportCreation(staff);
      return database.watchProvider.findMany({
        select: { id: true, name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 200,
      });
    },
    person,
    reference,
    active,
    create,
    save,
    transition,
    list,
    get: async (staff: StaffContext, id: string) =>
      resolvedView(await load(staff, id)),
  };
}

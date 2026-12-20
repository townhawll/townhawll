import {
  scheduleMediaDispatch,
  type MediaDispatchScheduler,
} from "../media-dispatch.ts";
import {
  verifyNewFranchises,
  validateFranchiseSelections,
} from "./franchise-discovery.ts";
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
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import {
  readEditorialArtwork,
  readEditorialArtworkHistory,
  requestCatalogueArtworkRetry,
  replaceEditorialArtwork,
  rollbackEditorialArtwork,
} from "./media.ts";
import { createLogger } from "@townhawll/observability/logger";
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
  readSavedEditorialDocument,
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
  editorialContentChanged,
  values,
  biographyInputField,
  biographyNeedsPreparation,
  editPersonBiography,
  featuredBiographyIssues,
} from "./document.ts";
import { randomUUID } from "node:crypto";
import { allocateTitleSlug } from "../title-slug-repository.ts";
import {
  checkCatalogueDuplicates,
  createImportOperation,
  transitionImportOperation,
} from "../repository.ts";
import { databaseErrorCode } from "../errors.ts";
import { validateImportSubmission } from "../validation.ts";
import type { DuplicateCheckResult } from "../contracts.ts";
import type { TaxonomySnapshot } from "../taxonomy/index.ts";
import { acceptedEditorialSubmission } from "./document.ts";
import {
  canonicalTitleData,
  persistCanonicalRelationships,
} from "./canonical-data.ts";
import { personCandidateSchema } from "@townhawll/integrations/catalogue-candidates";
import { selectedFeaturedCast, selectedFeaturedCrew } from "./contributors.ts";
import { prepareBiography } from "./biographies.ts";
import {
  biographyProposalSchema,
  type BiographyProposal,
} from "./biography-contracts.ts";

import { createGameDraftOperations } from "./game-import.ts";
import { canonicalGameClassificationReady } from "./game-import-classification.ts";
import {
  eligibleDraftExpansions,
  mergeRelatedGameCandidates,
  persistDraftGameChildren,
  validateDraftGameChildren,
} from "./draft-game-children.ts";
import {
  createRelatedGameDiscovery,
  resolveRelatedGameIdentities,
  type RelatedGameDiscoveryResult,
} from "./related-game-discovery.ts";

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
  const document = readSavedEditorialDocument(row.data);
  const edits = currentEditorialEdits(document);
  return {
    id: row.id,
    creatorId: row.creatorId,
    status:
      row.status === "READY" &&
      (edits.canonical.slug !== document.edits.canonical.slug ||
        featuredBiographyIssues({ ...document, edits }).length > 0)
        ? "WORKING"
        : row.status,
    revision: row.revision,
    currentStep: row.currentStep,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    document: { ...document, edits },
  };
}
// Provider evidence is immutable. Carry only current operations across the
// revision change so that stale or superseded proposals stay ineligible.
async function carryFranchiseProposal(
  tx: Prisma.TransactionClient,
  draftId: string,
  revision: number,
  edits: EditorialDocument["edits"],
) {
  const operation = await tx.aiEnrichmentOperation.findFirst({
    where: { draftId, task: "FRANCHISE_DISCOVERY" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      status: true,
      draftRevision: true,
      proposal: { select: { status: true } },
    },
  });
  const review = edits.aiReviews?.find(
    (item) => item.operationId === operation?.id,
  );
  if (
    operation &&
    ["PENDING", "RUNNING", "COMPLETED"].includes(operation.status) &&
    (operation.status !== "COMPLETED" ||
      operation.proposal?.status === "PENDING") &&
    (operation.draftRevision === revision || review?.revision === revision)
  )
    edits.aiReviews = [
      ...(edits.aiReviews ?? [])
        .filter((item) => item.operationId !== operation.id)
        .slice(-99),
      {
        ...(review ?? {
          operationId: operation.id,
          overview: null,
          genres: [],
          keywords: [],
        }),
        revision: revision + 1,
      },
    ];
}

export function createEditorialRepository(
  database: Database,
  discoverRelated: (
    identity: ProviderIdentity,
  ) => Promise<RelatedGameDiscoveryResult> = (identity) =>
    createRelatedGameDiscovery(database).refresh(identity),
  scheduleDispatch?: MediaDispatchScheduler,
) {
  async function validateAvailability(document: EditorialDocument) {
    await validateFranchiseSelections(database, document);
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
    reader: Pick<Prisma.TransactionClient, "personProviderMapping"> = database,
  ): Promise<EditorialDocument> {
    const ids = document.source.people
      .filter((p) => p.identity.provider === "TMDB")
      .map((p) => p.identity.id);
    if (!ids.length) return document;
    const mappings = await reader.personProviderMapping.findMany({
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
        (mapping) =>
          reference.identity.provider === "TMDB" &&
          mapping.providerPersonId === reference.identity.id,
      )?.person;
      const cached = document.personDetails?.find(
        (entry) =>
          providerIdentityKey(entry.person.identity) ===
          providerIdentityKey(reference.identity),
      );
      if (!row) {
        // Unchanged provider people are already in the source snapshot.
        if (!cached) return null;
        return !cached.existingPersonId
          ? cached
          : { person: reference, existingPersonId: null };
      }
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
          ...(cached?.person ?? {}),
          name: row.name,
          biography: row.biography?.trim()
            ? field(row.biography)
            : cached?.person.biography.state === "known" &&
                !cached.person.biography.evidence.includes(
                  "TOWNHAWLL_EXISTING_PERSON",
                )
              ? cached.person.biography
              : reference.biography,
          birthday: field(row.birthday?.toISOString().slice(0, 10) ?? null),
          deathday: field(row.deathday?.toISOString().slice(0, 10) ?? null),
          placeOfBirth: field(row.placeOfBirth),
          detailStatus: "AVAILABLE" as const,
        },
      };
    });
    return personDetails
      .filter((detail) => detail !== null)
      .reduce(withEditorialPerson, document);
  }
  async function resolvedView(
    row: Row,
    reader?: Pick<Prisma.TransactionClient, "personProviderMapping">,
  ): Promise<EditorialDraft> {
    const draft = view(row);
    return { ...draft, document: await resolvePeople(draft.document, reader) };
  }
  function featuredPeople(document: EditorialDocument) {
    const candidate = materializeEditorial(document);
    return [
      ...new Map(
        [
          ...selectedFeaturedCast(candidate, document.edits.featuredCast),
          ...selectedFeaturedCrew(candidate, document.edits.featuredCrew),
        ].map((member) => [
          providerIdentityKey(member.person.identity),
          member,
        ]),
      ).values(),
    ];
  }
  function proposal(
    document: EditorialDocument,
    person: PersonCandidate,
  ): BiographyProposal {
    const detail = document.personDetails?.find(
      (entry) =>
        providerIdentityKey(entry.person.identity) ===
        providerIdentityKey(person.identity),
    );
    const base = prepareBiography(
      person,
      values(document.source.credits).filter(
        (credit) =>
          providerIdentityKey(credit.personIdentity) ===
          providerIdentityKey(person.identity),
      ),
    );
    const catalogue =
      person.biography.state === "known" &&
      person.biography.evidence.includes("TOWNHAWLL_EXISTING_PERSON");
    return biographyProposalSchema.parse({
      ...base,
      id: randomUUID(),
      ...(catalogue
        ? {
            text:
              person.biography.state === "known"
                ? person.biography.value
                : null,
            method: "CATALOGUE",
            quality: "REUSED",
            canonicalPersonId: detail?.existingPersonId ?? null,
            completeness: "PROFESSIONAL_BIOGRAPHY",
            evidence: [
              {
                kind: "CATALOGUE",
                excerpt:
                  "Existing catalogue Person biography reused by exact provider mapping.",
              },
            ],
            warnings: [
              "Existing catalogue biography reused unchanged. Corrections remain draft-only until catalogue persistence.",
            ],
          }
        : {}),
    });
  }
  async function persistPersonDocument(
    staff: StaffContext,
    old: Row,
    document: EditorialDocument,
    action: string,
    requestId: string,
    review?: {
      personId: string;
      proposalId: string | null;
      decision: "ACCEPTED" | "REJECTED";
    },
  ) {
    return database.$transaction(async (tx) => {
      const [updated] = await tx.editorialImportDraft.updateManyAndReturn({
        where: {
          id: old.id,
          revision: old.revision,
          status: { not: "DISCARDED" },
        },
        data: {
          data: json(document, old.data),
          status: "WORKING",
          revision: { increment: 1 },
          lastEditorId: staff.userId,
        },
      });
      if (!updated) throw new EditorialDraftError("CONFLICT");
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        action,
        targetType: "editorialDraft",
        targetId: old.id,
        result: "SUCCESS",
        requestId,
        changes: {
          revision: { before: old.revision, after: old.revision + 1 },
          ...(review ? { biography: review } : {}),
        },
      });
      return view(updated);
    });
  }
  async function biographies(
    staff: StaffContext,
    id: string,
    revision: number,
    fetchPerson: (id: string, signal?: AbortSignal) => Promise<PersonCandidate>,
    requestId: string,
    identity?: ProviderIdentity,
  ) {
    const old = await load(staff, id),
      previous = await resolvedView(old);
    if (old.revision !== revision) throw new EditorialDraftError("CONFLICT");
    const savedDocument = readSavedEditorialDocument(old.data);
    const key = identity ? providerIdentityKey(identity) : null;
    const members = featuredPeople(previous.document).filter(
      (member) =>
        key === null || providerIdentityKey(member.person.identity) === key,
    );
    if (key !== null && !members.length)
      throw new EditorialDraftError("INVALID_INPUT");
    const pending = members
      .filter((member) =>
        biographyNeedsPreparation(previous.document, member.person.identity),
      )
      .slice(0, 50);
    if (!pending.length) return previous;
    let document = previous.document;
    const signal = AbortSignal.timeout(20000);
    for (
      let offset = 0;
      offset < pending.length && !signal.aborted;
      offset += 3
    ) {
      const prepared = await Promise.all(
        pending.slice(offset, offset + 3).map(async (member) => {
          const reference =
            document.personDetails?.find(
              (entry) =>
                providerIdentityKey(entry.person.identity) ===
                providerIdentityKey(member.person.identity),
            )?.person ??
            document.source.people.find(
              (person) =>
                providerIdentityKey(person.identity) ===
                providerIdentityKey(member.person.identity),
            )!;
          let person = reference;
          const existing =
            reference.biography.state === "known" &&
            reference.biography.evidence.includes("TOWNHAWLL_EXISTING_PERSON");
          let failure: string | null = null;
          if (
            !existing &&
            (person.detailStatus !== "AVAILABLE" ||
              person.aliases === undefined ||
              person.careerCredits?.state !== "known")
          ) {
            try {
              const fetched = personCandidateSchema.parse(
                await fetchPerson(person.identity.id, signal),
              );
              if (
                providerIdentityKey(fetched.identity) !==
                  providerIdentityKey(reference.identity) ||
                providerIdentityKey(fetched.provenance.identity) !==
                  providerIdentityKey(reference.identity)
              )
                throw new EditorialDraftError("INVALID_SOURCE");
              person = {
                ...fetched,
                media: reference.media,
                biography:
                  fetched.biography.state === "known"
                    ? fetched.biography
                    : reference.biography,
              };
            } catch (error) {
              failure =
                error instanceof EditorialDraftError &&
                error.code === "INVALID_SOURCE"
                  ? "Provider person identity mismatch; fetched information was ignored."
                  : "Provider details unavailable; existing verified evidence was retained.";
            }
          }
          const result = proposal(document, person);
          if (failure) result.warnings.push(failure);
          return { person, proposal: result };
        }),
      );
      for (const item of prepared) {
        const existingPersonId =
          document.personDetails?.find(
            (entry) =>
              providerIdentityKey(entry.person.identity) ===
              providerIdentityKey(item.person.identity),
          )?.existingPersonId ?? null;
        document = withEditorialPerson(document, {
          person: item.person,
          existingPersonId,
        });
        document = {
          ...document,
          biographies: [
            ...(document.biographies ?? []).filter(
              (row) =>
                providerIdentityKey(row.identity) !==
                providerIdentityKey(item.person.identity),
            ),
            item.proposal,
          ],
        };
        const key = providerIdentityKey(item.person.identity),
          saved = savedDocument.edits.changes.people?.find(
            (person) => providerIdentityKey(person.identity) === key,
          ),
          priorProposal = previous.document.biographies?.find(
            (proposal) => providerIdentityKey(proposal.identity) === key,
          ),
          priorPerson =
            previous.document.personDetails?.find(
              (row) => providerIdentityKey(row.person.identity) === key,
            )?.person ??
            previous.document.source.people.find(
              (person) => providerIdentityKey(person.identity) === key,
            );
        const automaticInput =
          saved?.biography.state === "known" &&
          saved.biography.evidence.includes("BIOGRAPHY_INPUT") &&
          !saved.biography.evidence.includes("EDITORIAL_EDIT") &&
          (saved.biography.value === priorProposal?.text ||
            (priorPerson?.biography.state === "known" &&
              saved.biography.value === priorPerson.biography.value));
        if (
          item.proposal.method !== "CATALOGUE" &&
          (!saved || automaticInput) &&
          !savedDocument.edits.clearedBiographies?.some(
            (identity) => providerIdentityKey(identity) === key,
          )
        ) {
          const current =
            document.edits.changes.people?.find(
              (person) => providerIdentityKey(person.identity) === key,
            ) ?? item.person;
          document = {
            ...document,
            edits: {
              ...document.edits,
              changes: {
                ...document.edits.changes,
                people: [
                  ...(document.edits.changes.people ?? []).filter(
                    (person) => providerIdentityKey(person.identity) !== key,
                  ),
                  {
                    ...current,
                    biography: item.proposal.text
                      ? {
                          state: "known" as const,
                          value: item.proposal.text,
                          certainty: "PROVIDED" as const,
                          provenance: item.proposal.provenance,
                          evidence: ["BIOGRAPHY_INPUT"],
                        }
                      : missing,
                  },
                ],
              },
            },
          };
        }
      }
    }
    return persistPersonDocument(
      staff,
      old,
      document,
      "catalogue.draft.biographies_prepared",
      requestId,
    );
  }
  async function biography(
    staff: StaffContext,
    input: {
      id: string;
      revision: number;
      identity: ProviderIdentity;
      decision: "ACCEPTED" | "REJECTED";
    },
    requestId: string,
  ) {
    const old = await load(staff, input.id);
    if (old.revision !== input.revision)
      throw new EditorialDraftError("CONFLICT");
    const { document } = await resolvedView(old);
    const key = providerIdentityKey(input.identity),
      member = featuredPeople(document).find(
        (row) => providerIdentityKey(row.person.identity) === key,
      );
    if (!member) throw new EditorialDraftError("INVALID_INPUT");
    const proposed = document.biographies?.find(
        (row) => providerIdentityKey(row.identity) === key,
      ),
      current = biographyInputField(document, member.person);
    if (
      input.decision === "ACCEPTED" &&
      (current.state !== "known" || !current.value.trim())
    )
      throw new EditorialDraftError("INVALID_INPUT");
    const text = current.state === "known" ? current.value.trim() : null;
    const method =
      proposed?.text === text
        ? proposed.method
        : current.state === "known" &&
            current.evidence.includes("TOWNHAWLL_EXISTING_PERSON")
          ? ("CATALOGUE" as const)
          : ("MANUAL" as const);
    const edits =
      input.decision === "ACCEPTED" && text
        ? editPersonBiography(document.edits, member.person, text)
        : document.edits;
    return persistPersonDocument(
      staff,
      old,
      {
        ...document,
        edits,
        biographyReviews: [
          ...(document.biographyReviews ?? []).filter(
            (row) => providerIdentityKey(row.identity) !== key,
          ),
          {
            identity: member.person.identity,
            proposalId: proposed?.id ?? null,
            decision: input.decision,
            method,
            text: input.decision === "ACCEPTED" ? text : null,
          },
        ],
      },
      "catalogue.draft.biography_reviewed",
      requestId,
      {
        personId: key,
        proposalId: proposed?.id ?? null,
        decision: input.decision,
      },
    );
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
        person: {
          ...detailed,
          media: reference.media,
          biography:
            detailed.biography.state === "known"
              ? detailed.biography
              : resolved.person.biography,
        },
      };
    }
    let document = withEditorialPerson(previous.document, resolved);
    const key = providerIdentityKey(identity);
    if (
      featuredPeople(document).some(
        (member) => providerIdentityKey(member.person.identity) === key,
      ) &&
      !document.biographyReviews?.some(
        (review) => providerIdentityKey(review.identity) === key,
      )
    ) {
      document = {
        ...document,
        biographies: [
          ...(document.biographies ?? []).filter(
            (row) => providerIdentityKey(row.identity) !== key,
          ),
          proposal(document, resolved.person),
        ],
      };
    }
    return persistPersonDocument(
      staff,
      old,
      document,
      "catalogue.draft.person_resolved",
      requestId,
    );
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
      select: { id: true, creatorId: true, status: true, destination: true },
    });
    if (!row) return null;
    try {
      mayEdit(staff, row);
    } catch {
      throw new EditorialDraftError("IN_USE");
    }
    return { id: row.id };
  }
  async function load(staff: StaffContext, id: string, allowImported = false) {
    const row = await database.editorialImportDraft.findUnique({
      where: { id },
    });
    if (!row || row.destination !== "TITLE")
      throw new EditorialDraftError("NOT_FOUND");
    mayEdit(staff, row);
    if (row.importedTitleId && !allowImported)
      throw new EditorialDraftError("IMPORTED");
    return row;
  }
  async function loadGameChildren(staff: StaffContext, id: string) {
    const row = await load(staff, id);
    const document = readSavedEditorialDocument(row.data);
    if (!("game" in document.source) || document.gameChild)
      throw new EditorialDraftError("NOT_FOUND");
    return { row, document, source: document.source };
  }
  async function draftGameChildren(staff: StaffContext, id: string) {
    const { row, document } = await loadGameChildren(staff, id);
    const candidates = document.relatedGameCandidates ?? [];
    return {
      id,
      revision: row.revision,
      status: row.status,
      selected: document.edits.gameChildren ?? [],
      candidates: candidates.filter((candidate) => !candidate.reviewOnly),
      reviewCandidates: candidates.filter((candidate) => candidate.reviewOnly),
      needsReview: document.relatedGameReview ?? [],
      matches: await resolveRelatedGameIdentities(database, [
        ...candidates.flatMap(({ claims }) =>
          claims.map(({ identity }) => identity),
        ),
        ...(document.relatedGameReview ?? []).map(({ identity }) => identity),
      ]),
      eligibleExpansions: await eligibleDraftExpansions(database, document),
    };
  }
  async function refreshDraftGameChildren(
    staff: StaffContext,
    id: string,
    revision: number,
    requestId: string,
  ) {
    const { row, document, source } = await loadGameChildren(staff, id);
    if (revision !== row.revision) throw new EditorialDraftError("CONFLICT");
    const discovery = await discoverRelated(source.title.identity);
    const candidates = mergeRelatedGameCandidates(
      document.relatedGameCandidates ?? [],
      [...discovery.candidates, ...discovery.reviewCandidates],
      document.edits.gameChildren ?? [],
      new Set([
        ...discovery.excludedIds,
        ...discovery.independent.map(({ identity }) => identity.id),
        ...discovery.needsReview
          .filter(({ candidateId }) => !candidateId)
          .map(({ identity }) => identity.id),
      ]),
    );
    const eligibleExpansions = await eligibleDraftExpansions(
      database,
      document,
    );
    const retained = await resolveRelatedGameIdentities(
      database,
      candidates.flatMap(({ claims }) =>
        claims.map(({ identity }) => identity),
      ),
    );
    const matches = [
      ...new Map(
        [...discovery.matches, ...retained].map((match) => [match.key, match]),
      ).values(),
    ];
    const updated = await database.$transaction(async (tx) => {
      await lockTaxonomy(tx);
      await carryFranchiseProposal(tx, id, revision, document.edits);
      const result = await tx.editorialImportDraft.updateMany({
        where: {
          id,
          revision,
          destination: "TITLE",
          status: { not: "DISCARDED" },
          importedTitleId: null,
        },
        data: {
          data: json(
            {
              ...document,
              relatedGameCandidates: candidates,
              relatedGameReview: discovery.needsReview,
            },
            row.data,
          ),
          status: "WORKING",
          revision: { increment: 1 },
          lastEditorId: staff.userId,
        },
      });
      if (result.count !== 1) throw new EditorialDraftError("CONFLICT");
      await appendAuditEvent(tx, {
        actorId: staff.userId,
        actorRoles: [...staff.roles],
        requestId,
        action: "catalogue.draft.game_content_refreshed",
        targetType: "editorialDraft",
        targetId: id,
        result: "SUCCESS",
        changes: { revision: { before: revision, after: revision + 1 } },
      });
      return tx.editorialImportDraft.findUniqueOrThrow({
        where: { id },
        select: { revision: true, status: true },
      });
    });
    return {
      id,
      ...updated,
      ...discovery,
      candidates: candidates.filter((candidate) => !candidate.reviewOnly),
      reviewCandidates: candidates.filter((candidate) => candidate.reviewOnly),
      matches,
      selected: document.edits.gameChildren ?? [],
      eligibleExpansions,
    };
  }
  async function submit(
    staff: StaffContext,
    id: string,
    revision: number,
    requestId: string,
    review: (
      document: EditorialDocument,
      duplicates: DuplicateCheckResult,
      taxonomy: TaxonomySnapshot,
    ) => { ready: boolean },
  ) {
    requireImportCreation(staff);
    try {
      const committed = await database.$transaction(
        async (tx) => {
          await lockTaxonomy(tx);
          await tx.$queryRaw`SELECT id FROM editorial_import_drafts WHERE id=${id}::uuid FOR UPDATE`;
          const row = await tx.editorialImportDraft.findUnique({
            where: { id },
            include: {
              importedTitle: { select: { id: true, title: true, slug: true } },
            },
          });
          if (!row || row.destination !== "TITLE")
            throw new EditorialDraftError("NOT_FOUND");
          mayEdit(staff, row);
          if (row.importedTitle)
            return { title: row.importedTitle, operationIds: [] as string[] };
          if (row.revision !== revision)
            throw new EditorialDraftError("CONFLICT");
          const draft = await resolvedView(row, tx);
          if (draft.status !== "READY")
            throw new EditorialDraftError("NOT_READY");
          const document = draft.document;
          if (!canonicalGameClassificationReady(document))
            throw new EditorialDraftError("GAME_CLASSIFICATION_REQUIRED");
          validateEditorialEdits(document, document.edits);
          await validateDraftGameChildren(tx, staff, document);
          const taxonomy = await readTaxonomy(tx);
          const validated = validateImportSubmission(
            acceptedEditorialSubmission(document),
            taxonomy,
          );
          if (!validated.valid) throw new EditorialDraftError("NOT_READY");
          const submission = validated.data;
          if (
            submission.selectedMedia.length &&
            !(await catalogueMediaEnabled(tx, "INGESTION"))
          )
            throw new EditorialDraftError("MEDIA_INGESTION_PAUSED");
          const titleId = randomUUID();
          const slug = await allocateTitleSlug(tx, {
            titleId,
            title: submission.canonical.title,
            releaseYear: originalReleaseYear(
              submission.candidate.title.primaryReleaseDate,
            ),
          });
          const duplicates = await checkCatalogueDuplicates(tx, submission);
          if (duplicates.exact.length)
            throw new EditorialDraftError("IMPORT_DUPLICATE");
          if (!review(document, duplicates, taxonomy).ready)
            throw new EditorialDraftError("NOT_READY");
          const operation = await createImportOperation(
            tx,
            staff,
            submission,
            `editorial-${id}-${revision}`,
            requestId,
          );
          const running = await transitionImportOperation(
            tx,
            staff,
            {
              operationId: operation.id,
              expectedVersion: operation.version,
              status: "RUNNING",
            },
            requestId,
          );
          const title = await tx.title.create({
            data: canonicalTitleData(titleId, slug, submission),
            select: { id: true, slug: true, title: true },
          });
          const operationIds = await persistCanonicalRelationships(
            tx,
            titleId,
            submission,
            document,
            taxonomy,
          );
          await persistDraftGameChildren(
            tx,
            staff,
            document,
            titleId,
            id,
            requestId,
          );
          await transitionImportOperation(
            tx,
            staff,
            {
              operationId: operation.id,
              expectedVersion: running.version,
              status: "SUCCEEDED",
              resultTitleId: title.id,
            },
            requestId,
          );
          await tx.editorialImportDraft.update({
            where: { id },
            data: {
              importedTitleId: title.id,
              revision: { increment: 1 },
              lastEditorId: staff.userId,
            },
          });
          await appendAuditEvent(tx, {
            actorId: staff.userId,
            actorRoles: [...staff.roles],
            action: "catalogue.draft.imported",
            targetType: "editorialDraft",
            targetId: id,
            result: "SUCCESS",
            changes: { resultTitleId: { before: null, after: title.id } },
            requestId,
          });
          return { title, operationIds };
        },
        { timeout: 45000 },
      );
      scheduleMediaDispatch(database, committed.operationIds, scheduleDispatch);
      return committed.title;
    } catch (error) {
      const safe =
        databaseErrorCode(error) === "P2002"
          ? new EditorialDraftError("IMPORT_DUPLICATE")
          : error instanceof EditorialDraftError
            ? error
            : new EditorialDraftError("UNAVAILABLE");
      if (!["NOT_FOUND", "FORBIDDEN"].includes(safe.code)) {
        try {
          await database.$transaction((tx) =>
            appendAuditEvent(tx, {
              actorId: staff.userId,
              actorRoles: [...staff.roles],
              action: "catalogue.import.submission_failed",
              targetType: "editorialDraft",
              targetId: id,
              result: "FAILURE",
              changes: { failureCode: { before: null, after: safe.code } },
              requestId,
            }),
          );
        } catch {
          createLogger("content.editorial").warn(
            { event: "catalogue.import.failure_audit_unavailable", requestId },
            "Could not record catalogue submission failure.",
          );
        }
      }
      throw safe;
    }
  }
  async function active(staff: StaffContext, identity: ProviderIdentity) {
    requireImportCreation(staff);
    const row = await database.editorialImportDraft.findFirst({
      where: {
        provider: identity.provider,
        providerEntity: identity.entity,
        providerExternalId: identity.id,
        destination: "TITLE",
        status: { not: "DISCARDED" },
        importedTitleId: null,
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
    aiContext?: {
      transaction: Prisma.TransactionClient;
      lockedDraft: Row;
      taxonomy: TaxonomySnapshot;
    },
  ) {
    const old = aiContext?.lockedDraft ?? (await load(staff, input.id));
    if (aiContext) {
      if (old.id !== input.id || old.destination !== "TITLE")
        throw new EditorialDraftError("NOT_FOUND");
      mayEdit(staff, old);
      if (old.importedTitleId) throw new EditorialDraftError("IMPORTED");
      if (!hasPermission(staff.roles, PERMISSION.AI_VERIFY))
        throw new EditorialDraftError("FORBIDDEN");
    }
    if (old.revision !== input.revision)
      throw new EditorialDraftError("CONFLICT");
    const previous = await resolvedView(old, aiContext?.transaction);
    const edits = validateEditorialEdits(previous.document, input.edits),
      document = { ...previous.document, edits },
      contentChanged = editorialContentChanged(previous.document.edits, edits, {
        ignoreFranchiseDismissals: true,
      });
    if (
      !aiContext &&
      (JSON.stringify(edits.aiReviews ?? []) !==
        JSON.stringify(previous.document.edits.aiReviews ?? []) ||
        (edits.overviewSelection?.source === "AI" &&
          (previous.document.edits.overviewSelection?.source !== "AI" ||
            edits.overviewSelection.operationId !==
              previous.document.edits.overviewSelection.operationId)))
    )
      throw new EditorialDraftError("INVALID_INPUT");
    await verifyNewFranchises(document, previous.document);
    await validateAvailability(document);
    const persist = async (tx: Prisma.TransactionClient) => {
      if (!aiContext) await lockTaxonomy(tx);
      if (!aiContext) await validateDraftGameChildren(tx, staff, document);
      checkDraftTaxonomy(
        edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
        previous.document.edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
        document.source.title.type,
        aiContext?.taxonomy ?? (await readTaxonomy(tx)),
      );
      if (!contentChanged || aiContext)
        await carryFranchiseProposal(tx, old.id, input.revision, edits);
      const [updated] = await tx.editorialImportDraft.updateManyAndReturn({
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
      if (!updated) throw new EditorialDraftError("CONFLICT");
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
            previous.document.edits.changes.title?.ageRatingOverride,
          ) !== JSON.stringify(edits.changes.title?.ageRatingOverride)
            ? {
                ageRatingOverride: {
                  source: edits.changes.title?.ageRatingOverride
                    ? "MANUAL"
                    : "AUTOMATIC",
                  before:
                    previous.document.edits.changes.title?.ageRatingOverride
                      ?.bucket ?? null,
                  after: edits.changes.title?.ageRatingOverride?.bucket ?? null,
                  hasReason: !!edits.changes.title?.ageRatingOverride?.reason,
                  hasEvidence:
                    !!edits.changes.title?.ageRatingOverride?.evidence,
                },
              }
            : {}),
          ...(JSON.stringify(previous.document.edits.overviewSelection) !==
            JSON.stringify(edits.overviewSelection) ||
          JSON.stringify(previous.document.edits.changes.title?.overview) !==
            JSON.stringify(edits.changes.title?.overview)
            ? {
                overview: {
                  source: edits.overviewSelection?.source ?? "UNRESOLVED",
                  operationId: edits.overviewSelection?.operationId ?? null,
                  changed: true,
                },
              }
            : {}),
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
          ...(JSON.stringify(
            previous.document.edits.dismissedFranchiseLeads ?? [],
          ) !== JSON.stringify(edits.dismissedFranchiseLeads ?? [])
            ? {
                dismissedFranchiseLeads: {
                  before:
                    previous.document.edits.dismissedFranchiseLeads?.length ??
                    0,
                  after: edits.dismissedFranchiseLeads?.length ?? 0,
                },
              }
            : {}),
          revision: { before: input.revision, after: input.revision + 1 },
          currentStep: { before: old.currentStep, after: input.currentStep },
          editorialStatus: { before: old.status, after: "WORKING" },
        },
      });
      return view(updated);
    };
    return aiContext
      ? persist(aiContext.transaction)
      : database.$transaction(persist);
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
        destination: Row["destination"];
      }[]
    >`SELECT id, COALESCE(data->'gameChild'->>'name', NULLIF(data->'edits'->'canonical'->>'title',''), data->'source'->'title'->>'title') AS title,
             title_type AS type, status, revision, current_step AS "currentStep", updated_at AS "updatedAt",
             destination,
             data #>> '{edits,canonical,slug}' AS "savedSlug",
             COALESCE(data #> '{edits,changes,title,primaryReleaseDate}',data #> '{source,title,primaryReleaseDate}') AS release
      FROM editorial_import_drafts
      WHERE status <> 'DISCARDED' AND num_nonnulls(imported_title_id, imported_game_version_id, imported_game_edition_id, imported_game_add_on_id) = 0
        AND (creator_id=${staff.userId} OR ${all})
      ORDER BY updated_at DESC, id DESC LIMIT 20`;
    return rows.map(({ savedSlug, release, destination, ...row }) => {
      const parsed = candidateFieldSchema(releaseDateSchema).safeParse(release);
      const current = parsed.success
        ? titleSlug(row.title, originalReleaseYear(parsed.data))
        : null;
      return {
        ...row,
        status:
          destination === "TITLE" &&
          row.status === "READY" &&
          (!current || current !== savedSlug)
            ? "WORKING"
            : row.status,
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
  const gameImport = createGameDraftOperations(database, mayEdit, json);
  async function readDraftRow(row: Row) {
    if (!row.importedTitleId) return resolvedView(row);
    const title = await database.title.findUniqueOrThrow({
      where: { id: row.importedTitleId },
      select: {
        id: true,
        title: true,
        slug: true,
        deletedAt: true,
        publicationStatus: true,
      },
    });
    const { deletedAt, publicationStatus, ...identity } = title;
    return {
      ...view(row),
      importedTitle: {
        ...identity,
        ...(deletedAt && { deleted: true as const }),
        ...(publicationStatus === "PUBLISHED" && { published: true as const }),
      },
    };
  }

  return {
    draftGameChildren,
    refreshDraftGameChildren,
    gameImport,
    draftPage: async (
      staff: StaffContext,
      id: string,
      forceClassify: boolean,
    ) => {
      const row = await database.editorialImportDraft.findUnique({
        where: { id },
      });
      if (!row) throw new EditorialDraftError("NOT_FOUND");
      mayEdit(staff, row);
      const plan =
        row.titleType === "GAME" ? await gameImport.plan(staff, id, row) : null;
      const classificationRequired =
        plan &&
        !plan.importedTitleId &&
        (forceClassify || !plan.canonicalReady);
      const draft =
        row.destination === "TITLE" && !classificationRequired && !plan?.result
          ? await readDraftRow(row)
          : null;
      return { plan, draft };
    },
    validateAvailability: async (
      staff: StaffContext,
      document: EditorialDocument,
    ) => {
      requireImportCreation(staff);
      validateEditorialEdits(document, document.edits);
      await validateAvailability(document);
      await validateDraftGameChildren(database, staff, document);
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
    biographies,
    biography,
    reference,
    active,
    create,
    save,
    transition,
    submit,
    mediaStatus: async (staff: StaffContext, id: string) => {
      const row = await load(staff, id, true);
      if (!row.importedTitleId) throw new EditorialDraftError("NOT_FOUND");
      return readEditorialArtwork(
        database,
        staff,
        row.importedTitleId,
        view(row).document,
      );
    },
    mediaHistory: async (
      staff: StaffContext,
      id: string,
      assetId: string,
      requestId: string,
    ) => {
      const row = await load(staff, id, true);
      if (!row.importedTitleId) throw new EditorialDraftError("NOT_FOUND");
      return readEditorialArtworkHistory(
        database,
        staff,
        row.importedTitleId,
        assetId,
        requestId,
      );
    },
    replaceMedia: async (
      staff: StaffContext,
      input: Parameters<typeof replaceEditorialArtwork>[4],
      requestId: string,
    ) => {
      const row = await load(staff, input.id, true);
      if (!row.importedTitleId) throw new EditorialDraftError("NOT_FOUND");
      return replaceEditorialArtwork(
        database,
        staff,
        row.importedTitleId,
        view(row).document,
        input,
        requestId,
        scheduleDispatch,
      );
    },
    rollbackMedia: async (
      staff: StaffContext,
      input: Parameters<typeof rollbackEditorialArtwork>[3],
      requestId: string,
    ) => {
      const row = await load(staff, input.id, true);
      if (!row.importedTitleId) throw new EditorialDraftError("NOT_FOUND");
      await rollbackEditorialArtwork(
        database,
        staff,
        row.importedTitleId,
        input,
        requestId,
      );
      return readEditorialArtwork(
        database,
        staff,
        row.importedTitleId,
        view(row).document,
      );
    },
    retryMedia: async (
      staff: StaffContext,
      id: string,
      operationId: string,
      requestId: string,
    ) => {
      if (!hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE))
        throw new EditorialDraftError("FORBIDDEN");
      const row = await load(staff, id, true);
      const titleId = row.importedTitleId;
      if (!titleId) throw new EditorialDraftError("NOT_FOUND");
      await requestCatalogueArtworkRetry(
        database,
        staff,
        titleId,
        operationId,
        requestId,
        scheduleDispatch,
      );
      return readEditorialArtwork(database, staff, titleId, view(row).document);
    },
    list,
    get: async (staff: StaffContext, id: string) => {
      const row = await load(staff, id, true);
      return readDraftRow(row);
    },
  };
}

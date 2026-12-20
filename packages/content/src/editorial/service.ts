import type { MediaDispatchScheduler } from "../media-dispatch.ts";
import { z } from "zod";
import { providerDiscovery } from "../discovery-providers.ts";
import { franchiseNameKey } from "./franchise-evidence.ts";
import {
  discoverGameAdaptation,
  discoverFranchiseMembers,
  searchCatalogueFranchises,
  searchExternalFranchises,
} from "./franchise-discovery.ts";
import { TaxonomyError } from "../taxonomy/contracts.ts";
import { readTaxonomy } from "../taxonomy/repository.ts";
import type { TaxonomySnapshot } from "../taxonomy/index.ts";
import { emptyTaxonomySelection } from "../taxonomy/index.ts";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { takeRateLimit } from "@townhawll/cache";
import { createTmdbAdapter } from "@townhawll/integrations/tmdb";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import { createLogger } from "@townhawll/observability/logger";
import type { ProviderIdentity } from "@townhawll/integrations/identity";
import type { EditorialCandidateHandoff } from "../discovery-contracts.ts";
import type { DuplicateCheckResult } from "../contracts.ts";
import { createIngestionRepository } from "../repository.ts";
import { requireImportCreation } from "../authorization.ts";
import {
  validateImportSubmission,
  validateReviewCandidate,
} from "../validation.ts";
import { createEditorialRepository } from "./repository.ts";
import {
  acceptedEditorialSubmission,
  materializeEditorial,
  validateEditorialEdits,
  editorialRequirements,
  currentEditorialEdits,
  featuredBiographyIssues,
} from "./document.ts";
import {
  draftIdSchema,
  draftSaveSchema,
  editorialRequestSchema,
  replaceArtworkRequest,
  rollbackArtworkRequest,
  EditorialDraftError,
  type EditorialDocument,
  type EditorialDraft,
  type EditorialReview,
} from "./contracts.ts";

import { duplicateFingerprint } from "./fingerprint.ts";
import { canonicalGameClassificationReady } from "./game-import-classification.ts";
import { normalizeTitleSlugName, originalReleaseYear } from "../title-slugs.ts";
let tmdbPeople: ReturnType<typeof createTmdbAdapter> | undefined;
export { duplicateFingerprint } from "./fingerprint.ts";
export function reviewEditorialDocument(
  document: EditorialDocument,
  duplicates: DuplicateCheckResult,
  taxonomy?: TaxonomySnapshot,
): EditorialReview {
  validateEditorialEdits(document, document.edits);
  const candidate = materializeEditorial(document),
    report = validateReviewCandidate(
      {
        candidate,
        canonicalTaxonomy:
          document.edits.canonicalTaxonomy ?? emptyTaxonomySelection(),
        ...(document.gameSupplement
          ? { gameSupplement: document.gameSupplement }
          : {}),
        selectedMedia: document.edits.selectedMedia,
        selectedVideos: document.edits.selectedVideos,
      },
      taxonomy,
    );
  const submission = acceptedEditorialSubmission(document),
    accepted = validateImportSubmission(submission, taxonomy);
  const errors = [
      ...report.errors,
      ...accepted.errors,
      ...featuredBiographyIssues(document),
    ],
    warnings = [
      ...report.warnings,
      ...accepted.warnings,
      ...document.generationWarnings.filter(
        (issue) => issue.code === "STEAM_SUPPLEMENT_UNAVAILABLE",
      ),
    ];
  if (
    candidate.title.ageRating?.state === "known" &&
    candidate.title.ageRating.value.reviewRecommended
  )
    warnings.push({
      code: "AGE_RATING_FALLBACK_REVIEW",
      path: "changes.title.certifications",
    });
  if (
    editorialRequirements(document).length <
    editorialRequirements(document, true).length
  )
    warnings.push({
      code: "EMPTY_REQUIREMENT_TIERS_OMITTED",
      path: "changes.requirements",
    });
  if (
    document.gameSupplement?.systemRequirements.state === "known" &&
    editorialRequirements({
      ...document,
      edits: {
        ...document.edits,
        changes: { ...document.edits.changes, requirements: undefined },
      },
    }).length < document.gameSupplement.systemRequirements.value.length
  )
    warnings.push({
      code: "STEAM_REQUIREMENT_SCOPE_UNCONFIRMED",
      path: "gameSupplement",
    });
  if (!document.edits.canonical.title.trim())
    errors.push({ code: "CANONICAL_TITLE_REQUIRED", path: "canonical.title" });
  if (
    (document.source.title.overview.state === "known" ||
      candidate.title.overview.state === "known") &&
    !currentEditorialEdits(document).overviewSelection
  )
    errors.push({
      code: "OVERVIEW_SELECTION_REQUIRED",
      path: "changes.title.overview",
    });
  if (candidate.title.isAnime.state !== "known")
    errors.push({
      code: "ANIME_SELECTION_REQUIRED",
      path: "changes.title.isAnime",
    });
  if (!normalizeTitleSlugName(document.edits.canonical.title))
    errors.push({ code: "SLUG_TITLE_REQUIRED", path: "canonical.title" });
  if (originalReleaseYear(candidate.title.primaryReleaseDate) === null)
    errors.push({
      code: "SLUG_RELEASE_YEAR_REQUIRED",
      path: "candidate.title.primaryReleaseDate",
    });
  const fingerprint = duplicateFingerprint(duplicates);
  const resolved =
    document.edits.duplicateResolution?.fingerprint === fingerprint &&
    document.edits.duplicateResolution.reason.length >= 15;
  if (duplicates.exact.length)
    errors.push({ code: "EXACT_DUPLICATE", path: "duplicates" });
  if (duplicates.truncated)
    errors.push({ code: "DUPLICATE_CHECK_INCOMPLETE", path: "duplicates" });
  if (duplicates.possible.length && !resolved)
    errors.push({
      code: "POSSIBLE_DUPLICATE_REQUIRES_REVIEW",
      path: "duplicates",
    });
  if (duplicates.possible.length && resolved)
    warnings.push({
      code: "POSSIBLE_DUPLICATE_EXPLICITLY_RESOLVED",
      path: "duplicates",
    });
  const unique = <T>(rows: T[]) => [
    ...new Map(rows.map((row) => [JSON.stringify(row), row])).values(),
  ];
  if (!canonicalGameClassificationReady(document))
    errors.push({
      code: "GAME_CLASSIFICATION_REQUIRED",
      path: "changes.gameMetadata.gameType",
    });
  return {
    errors: unique(errors),
    warnings: unique(warnings),
    missing: unique([...report.missing, ...accepted.missing]),
    duplicates,
    duplicateFingerprint: fingerprint,
    ready: errors.length === 0,
  };
}
interface Dependencies {
  fetchPerson?: (id: string, signal?: AbortSignal) => Promise<PersonCandidate>;
  requireStaff(): Promise<StaffContext>;
  repository?: ReturnType<typeof createEditorialRepository>;
  rateLimit?: typeof takeRateLimit;
  scheduleMediaDispatch?: MediaDispatchScheduler;
}
export function createEditorialService(dependencies: Dependencies) {
  const logger = createLogger("content.editorial");
  const fetchBiographyPerson = (id: string, signal?: AbortSignal) =>
    dependencies.fetchPerson
      ? dependencies.fetchPerson(id, signal)
      : (tmdbPeople ??= createTmdbAdapter()).getPerson(id, {
          careerCredits: true,
          ...(signal ? { signal } : {}),
        });
  async function evaluate(draft: EditorialDraft) {
    const { db } = await import("@townhawll/db"),
      candidate = materializeEditorial(draft.document);
    const duplicates = await createIngestionRepository(db).checkDuplicates({
      canonical: {
        title: draft.document.edits.canonical.title,
        type: candidate.title.type,
      },
      candidate,
      ...(draft.document.gameSupplement
        ? { gameSupplement: draft.document.gameSupplement }
        : {}),
    });
    const review = reviewEditorialDocument(
      draft.document,
      duplicates,
      await readTaxonomy(db),
    );
    if (
      draft.document.edits.canonical.slug &&
      (await db.title.findUnique({
        where: { slug: draft.document.edits.canonical.slug },
        select: { id: true },
      }))
    ) {
      review.warnings.push({
        code: "SLUG_DISAMBIGUATION_REQUIRED",
        path: "canonical.slug",
      });
    }
    return review;
  }
  async function run<T>(
    operation: string,
    requestId: string,
    execute: (
      staff: StaffContext,
      repository: ReturnType<typeof createEditorialRepository>,
    ) => Promise<T>,
  ): Promise<T> {
    const staff = await dependencies.requireStaff();
    try {
      try {
        requireImportCreation(staff);
      } catch {
        throw new EditorialDraftError("FORBIDDEN");
      }
      const limit = await (dependencies.rateLimit ?? takeRateLimit)({
        namespace: `catalogue-editorial:${operation}`,
        signal: staff.userId,
        limit:
          operation === "review" || operation === "gameChildren"
            ? 10
            : operation === "person"
              ? 30
              : 60,
        windowSeconds: 60,
      });
      if (!limit.allowed) throw new EditorialDraftError("RATE_LIMITED");
      const repository =
        dependencies.repository ??
        createEditorialRepository(
          (await import("@townhawll/db")).db,
          undefined,
          dependencies.scheduleMediaDispatch,
        );
      return await execute(staff, repository);
    } catch (error) {
      if (error instanceof TaxonomyError)
        throw new EditorialDraftError(
          error.code === "CONFLICT" ? "CONFLICT" : "INVALID_INPUT",
        );
      if (error instanceof EditorialDraftError) throw error;
      logger.error(
        {
          event: "catalogue.editorial.failed",
          operation,
          requestId,
          userId: staff.userId,
        },
        "Editorial draft operation failed.",
      );
      throw new EditorialDraftError("UNAVAILABLE");
    }
  }
  return {
    gameChildren: (input: unknown, requestId: string) =>
      run("gameChildren", requestId, async (staff, repository) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
        const value = parsed.data;
        if (value.action === "draftGameChildren")
          return repository.draftGameChildren(staff, value.id);
        if (value.action === "refreshDraftGameChildren")
          return repository.refreshDraftGameChildren(
            staff,
            value.id,
            value.revision,
            requestId,
          );
        throw new EditorialDraftError("INVALID_INPUT");
      }),
    gameImportPlan: (id: string, requestId: string) =>
      run("gameImport", requestId, (staff, repository) => {
        if (!draftIdSchema.safeParse(id).success)
          throw new EditorialDraftError("NOT_FOUND");
        return repository.gameImport.plan(staff, id);
      }),
    gameImport: (input: unknown, requestId: string) =>
      run("gameImport", requestId, async (staff, repository) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
        const value = parsed.data;
        switch (value.action) {
          case "gameImportPlan":
            return repository.gameImport.plan(staff, value.id);
          case "classifyGame":
            return repository.gameImport.classify(staff, value, requestId);
          case "saveGameChild":
            return repository.gameImport.save(staff, value, requestId);
          case "reviewGameChild":
            return repository.gameImport.review(staff, value, requestId);
          case "submitGameChild":
            return repository.gameImport.submit(staff, value, requestId);
          case "discardGameChild":
            return repository.gameImport.discard(staff, value, requestId);
          default:
            throw new EditorialDraftError("INVALID_INPUT");
        }
      }),
    lookupFranchiseSpinOff: (id: string, input: unknown, requestId: string) =>
      run("franchises", requestId, async (staff, repository) => {
        const lead = z
          .strictObject({
            title: z.string().trim().min(2).max(100),
            type: z.enum(["MOVIE", "SERIES", "GAME"]),
            year: z.number().int().min(1800).max(2100).nullable(),
          })
          .safeParse(input);
        if (!draftIdSchema.safeParse(id).success || !lead.success)
          throw new EditorialDraftError("INVALID_INPUT");
        const draft = await repository.get(staff, id);
        const { title, type, year } = lead.data;
        const key = franchiseNameKey(title);
        const { summaries } = await providerDiscovery.search(type, title, 1);
        return summaries
          .filter(
            (summary) =>
              (franchiseNameKey(summary.title) === key ||
                (summary.originalTitle &&
                  franchiseNameKey(summary.originalTitle) === key)) &&
              (year === null ||
                originalReleaseYear(summary.releaseDate) === year) &&
              (summary.identity.provider !==
                draft.document.source.title.identity.provider ||
                summary.identity.entity !==
                  draft.document.source.title.identity.entity ||
                summary.identity.id !==
                  draft.document.source.title.identity.id),
          )
          .slice(0, 4)
          .map(({ identity, title, releaseDate }) => ({
            identity,
            title,
            year: originalReleaseYear(releaseDate),
          }));
      }),
    franchiseAdaptation: (id: string, requestId: string) =>
      run("franchises", requestId, async (staff, repository) => {
        if (!draftIdSchema.safeParse(id).success)
          throw new EditorialDraftError("INVALID_INPUT");
        const draft = await repository.get(staff, id);
        return discoverGameAdaptation(draft.document.source);
      }),
    franchiseMembers: (id: string, key: string, requestId: string) =>
      run("franchises", requestId, async (staff, repository) => {
        if (
          !draftIdSchema.safeParse(id).success ||
          !z.string().min(1).max(100).safeParse(key).success
        )
          throw new EditorialDraftError("INVALID_INPUT");
        const draft = await repository.get(staff, id);
        return discoverFranchiseMembers(
          (await import("@townhawll/db")).db,
          draft.document,
          key,
        );
      }),
    searchFranchises: (id: string, query: string, requestId: string) =>
      run("franchises", requestId, async (staff, repository) => {
        if (
          !draftIdSchema.safeParse(id).success ||
          !z.string().trim().min(2).max(100).safeParse(query).success
        )
          throw new EditorialDraftError("INVALID_INPUT");
        const draft = await repository.get(staff, id);
        const [catalogue, provider] = await Promise.all([
          searchCatalogueFranchises(
            (await import("@townhawll/db")).db,
            query.trim(),
          ),
          searchExternalFranchises(
            draft.document.source.title.type,
            query.trim(),
          ).catch(() => null),
        ]);
        return { catalogue, provider };
      }),
    biographies: (input: unknown, requestId: string) =>
      run("person", requestId, async (staff, r) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success || parsed.data.action !== "biographies")
          throw new EditorialDraftError("INVALID_INPUT");
        return r.biographies(
          staff,
          parsed.data.id,
          parsed.data.revision,
          fetchBiographyPerson,
          requestId,
          parsed.data.identity,
        );
      }),
    biography: (input: unknown, requestId: string) =>
      run("person", requestId, async (staff, r) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success || parsed.data.action !== "biography")
          throw new EditorialDraftError("INVALID_INPUT");
        return r.biography(staff, parsed.data, requestId);
      }),
    person: (input: unknown, requestId: string) =>
      run("person", requestId, async (staff, r) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success || parsed.data.action !== "person")
          throw new EditorialDraftError("INVALID_INPUT");
        const { id, revision, identity } = parsed.data;
        return r.person(
          staff,
          id,
          revision,
          identity,
          dependencies.fetchPerson ??
            (async (personId) => {
              try {
                return await (tmdbPeople ??= createTmdbAdapter()).getPerson(
                  personId,
                );
              } catch {
                throw new EditorialDraftError("PERSON_UNAVAILABLE");
              }
            }),
          requestId,
        );
      }),
    accepted: (id: unknown, revision: number, requestId: string) =>
      run("review", requestId, async (staff, r) => {
        const parsed = draftIdSchema.safeParse(id);
        if (!parsed.success) throw new EditorialDraftError("NOT_FOUND");
        const draft = await r.get(staff, parsed.data);
        await r.validateAvailability(staff, draft.document);
        if (draft.revision !== revision)
          throw new EditorialDraftError("CONFLICT");
        if (draft.status !== "READY" || (await evaluate(draft)).ready !== true)
          throw new EditorialDraftError("NOT_READY");
        const validated = validateImportSubmission(
          acceptedEditorialSubmission(draft.document),
          await readTaxonomy((await import("@townhawll/db")).db),
        );
        if (!validated.valid) throw new EditorialDraftError("NOT_READY");
        const requirements = editorialRequirements(draft.document);
        return {
          draftId: draft.id,
          revision: draft.revision,
          submission: validated.data,
          overviewSelection: draft.document.edits.overviewSelection ?? null,
          featuredCrew: draft.document.edits.featuredCrew ?? [],
          featuredCast: draft.document.edits.featuredCast ?? [],
          biographyReviews: draft.document.biographyReviews ?? [],
          requirements,
          primaryVideoKey: draft.document.edits.primaryVideoKey,
          correctedSections: Object.keys(draft.document.edits.changes),
        };
      }),
    draftPage: (id: string, forceClassify: boolean, requestId: string) =>
      run("get", requestId, (staff, repository) => {
        if (!draftIdSchema.safeParse(id).success)
          throw new EditorialDraftError("NOT_FOUND");
        return repository.draftPage(staff, id, forceClassify);
      }),
    get: (id: unknown, requestId: string) =>
      run("get", requestId, async (staff, r) => {
        const value = draftIdSchema.safeParse(id);
        if (!value.success) throw new EditorialDraftError("NOT_FOUND");
        return r.get(staff, value.data);
      }),
    list: (requestId: string) =>
      run("list", requestId, (staff, r) => r.list(staff)),
    watchProviders: (requestId: string) =>
      run("get", requestId, (staff, r) => r.watchProviders(staff)),
    active: (identity: ProviderIdentity, requestId: string) =>
      run("get", requestId, (staff, r) => r.reference(staff, identity)),
    create: (handoff: EditorialCandidateHandoff, requestId: string) =>
      run("create", requestId, async (staff, r) => {
        const result = await r.create(staff, handoff, requestId);
        if (result.reused) return result;
        try {
          return {
            ...result,
            draft: await r.biographies(
              staff,
              result.draft.id,
              result.draft.revision,
              fetchBiographyPerson,
              requestId,
            ),
          };
        } catch {
          logger.warn(
            {
              event: "catalogue.biographies.deferred",
              draftId: result.draft.id,
              requestId,
            },
            "The saved draft is available; biography preparation can be retried.",
          );
          return { ...result, draft: await r.get(staff, result.draft.id) };
        }
      }),
    save: (input: unknown, requestId: string) =>
      run("save", requestId, (staff, r) => {
        const value = draftSaveSchema.safeParse(input);
        if (!value.success) throw new EditorialDraftError("INVALID_INPUT");
        return r.save(staff, value.data, requestId);
      }),
    submit: (input: unknown, requestId: string) =>
      run("submit", requestId, async (staff, r) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success || parsed.data.action !== "submit")
          throw new EditorialDraftError("INVALID_INPUT");
        return r.submit(
          staff,
          parsed.data.id,
          parsed.data.revision,
          requestId,
          reviewEditorialDocument,
        );
      }),
    mediaStatus: (id: string, requestId: string) =>
      run("mediaStatus", requestId, (staff, r) => r.mediaStatus(staff, id)),
    mediaHistory: (id: string, assetId: string, requestId: string) =>
      run("mediaHistory", requestId, (staff, r) =>
        r.mediaHistory(staff, id, assetId, requestId),
      ),
    replaceMedia: (input: unknown, requestId: string) =>
      run("replaceMedia", requestId, (staff, r) => {
        const parsed = replaceArtworkRequest.safeParse(input);
        if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
        return r.replaceMedia(staff, parsed.data, requestId);
      }),
    rollbackMedia: (input: unknown, requestId: string) =>
      run("rollbackMedia", requestId, (staff, r) => {
        const parsed = rollbackArtworkRequest.safeParse(input);
        if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
        return r.rollbackMedia(staff, parsed.data, requestId);
      }),
    retryMedia: (id: string, operationId: string, requestId: string) =>
      run("retryMedia", requestId, (staff, r) =>
        r.retryMedia(staff, id, operationId, requestId),
      ),
    discard: (input: unknown, requestId: string) =>
      run("discard", requestId, async (staff, r) => {
        const value = editorialRequestSchema.safeParse(input);
        if (!value.success || value.data.action !== "discard")
          throw new EditorialDraftError("INVALID_INPUT");
        await r.transition(
          staff,
          value.data.id,
          value.data.revision,
          "DISCARDED",
          requestId,
        );
        return { discarded: true };
      }),
    review: (input: unknown, requestId: string) =>
      run("review", requestId, async (staff, r) => {
        const parsed = editorialRequestSchema.safeParse(input);
        if (!parsed.success || parsed.data.action !== "review")
          throw new EditorialDraftError("INVALID_INPUT");
        const draft = await r.get(staff, parsed.data.id);
        await r.validateAvailability(staff, draft.document);
        if (draft.revision !== parsed.data.revision)
          throw new EditorialDraftError("CONFLICT");
        const review = await evaluate(draft);
        const next = review.ready
          ? await r.transition(
              staff,
              draft.id,
              draft.revision,
              "READY",
              requestId,
              draft.document.edits.duplicateResolution?.reason,
            )
          : draft;
        return { draft: next!, review };
      }),
  };
}

export type DraftGameChildrenView = Awaited<
  ReturnType<ReturnType<typeof createEditorialRepository>["draftGameChildren"]>
>;
export type RefreshedDraftGameChildren = Awaited<
  ReturnType<
    ReturnType<typeof createEditorialRepository>["refreshDraftGameChildren"]
  >
>;

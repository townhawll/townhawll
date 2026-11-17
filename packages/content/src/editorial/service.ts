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
} from "./document.ts";
import {
  draftIdSchema,
  draftSaveSchema,
  editorialRequestSchema,
  EditorialDraftError,
  type EditorialDocument,
  type EditorialDraft,
  type EditorialReview,
} from "./contracts.ts";

import { duplicateFingerprint } from "./fingerprint.ts";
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
  const errors = [...report.errors, ...accepted.errors],
    warnings = [
      ...report.warnings,
      ...accepted.warnings,
      ...document.generationWarnings.filter(
        (issue) => issue.code === "STEAM_SUPPLEMENT_UNAVAILABLE",
      ),
    ];
  if (
    document.edits.changes.requirements?.length &&
    editorialRequirements(document).length <
      document.edits.changes.requirements.length
  )
    warnings.push({
      code: "EMPTY_REQUIREMENT_TIERS_OMITTED",
      path: "changes.requirements",
    });
  if (!document.edits.canonical.title.trim())
    errors.push({ code: "CANONICAL_TITLE_REQUIRED", path: "canonical.title" });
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
  fetchPerson?: (id: string) => Promise<PersonCandidate>;
  requireStaff(): Promise<StaffContext>;
  repository?: ReturnType<typeof createEditorialRepository>;
  rateLimit?: typeof takeRateLimit;
}
export function createEditorialService(dependencies: Dependencies) {
  const logger = createLogger("content.editorial");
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
        limit: operation === "review" ? 10 : operation === "person" ? 30 : 60,
        windowSeconds: 60,
      });
      if (!limit.allowed) throw new EditorialDraftError("RATE_LIMITED");
      const repository =
        dependencies.repository ??
        createEditorialRepository((await import("@townhawll/db")).db);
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
          requirements,
          primaryVideoKey: draft.document.edits.primaryVideoKey,
          correctedSections: Object.keys(draft.document.edits.changes),
        };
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
      run("create", requestId, (staff, r) =>
        r.create(staff, handoff, requestId),
      ),
    save: (input: unknown, requestId: string) =>
      run("save", requestId, (staff, r) => {
        const value = draftSaveSchema.safeParse(input);
        if (!value.success) throw new EditorialDraftError("INVALID_INPUT");
        return r.save(staff, value.data, requestId);
      }),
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

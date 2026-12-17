import type { StaffContext } from "@townhawll/auth/staff-context";
import { appendAuditEvent } from "@townhawll/audit/server";
import { createEditorialRepository } from "@townhawll/content/editorial-repository";
import { editorialDocumentSchema } from "@townhawll/content/editorial-contracts";
import { editorialField } from "@townhawll/content/editorial";
import {
  emptyTaxonomySelection,
  taxonomySelectionIssues,
} from "@townhawll/content/taxonomy";
import {
  lockTaxonomy,
  readTaxonomy,
} from "@townhawll/content/taxonomy-repository";
import type { z } from "zod";
import {
  requireEditorial,
  requireEditorialPermission,
  lockOperation,
  operationRevisionCurrent,
  type Database,
} from "./repository.ts";
import { EnrichmentError } from "./contracts.ts";
import { editorialTasks, isReviewableEditorialPrompt } from "./tasks.ts";
import { contractSchemaFingerprint } from "./fingerprints.ts";
import { franchiseProposalSchema } from "./franchise-proposal.ts";
import { keywordProposalSchema } from "./keyword-proposal.ts";
import { revalidateKeywordSuggestion } from "./keyword-enrichment.ts";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  titleProposalSchema,
  editorialAiRequestSchema,
  type EditorialAiState,
  type EditorialTask,
} from "./title-proposal.ts";

type Decision = Extract<
  z.output<typeof editorialAiRequestSchema>,
  { action: "decide" }
>;
export function createEditorialEnrichmentRepository(db: Database) {
  const drafts = createEditorialRepository(db);
  async function latest(
    staff: StaffContext,
    draftId: string,
    task: EditorialTask = "OVERVIEW_GENRES",
  ): Promise<EditorialAiState | null> {
    requireEditorialPermission(staff);
    // Polling must not load/resolve multi-megabyte provider documents or people.
    const rows = await db.$queryRaw<
      {
        creatorId: string;
        revision: number;
        status: string;
        reviews: unknown;
      }[]
    >`SELECT creator_id AS "creatorId", revision, status, data->'edits'->'aiReviews' AS reviews FROM editorial_import_drafts WHERE id=${draftId}::uuid AND destination = 'TITLE'`;
    const draft = rows[0];
    if (!draft || draft.status === "DISCARDED")
      throw new EnrichmentError("NOT_FOUND");
    requireEditorial(staff, draft);
    const op = await db.aiEnrichmentOperation.findFirst({
      where: {
        draftId,
        task,
        outputContract: editorialTasks[task].id,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { proposal: true },
    });
    if (!op) return null;
    const proposal =
      task === "OVERVIEW_GENRES"
        ? titleProposalSchema.safeParse(op.proposal?.data)
        : null;
    const keywords =
      task === "KEYWORDS"
        ? keywordProposalSchema.safeParse(op.proposal?.data)
        : null;
    const franchises =
      task === "FRANCHISE_DISCOVERY"
        ? franchiseProposalSchema.safeParse(op.proposal?.data)
        : null;
    const taxonomyVersion =
      op.status === "COMPLETED" && op.taxonomyVersion !== null
        ? (await readTaxonomy(db)).version
        : op.taxonomyVersion;
    const stale =
      !isReviewableEditorialPrompt(task, op.promptVersion) ||
      op.policyVersion !== editorialTasks[task].policyVersion ||
      op.outputSchemaFingerprint !==
        contractSchemaFingerprint(editorialTasks[task]) ||
      !operationRevisionCurrent(op, draft.revision, {
        edits: { aiReviews: draft.reviews },
      }) ||
      taxonomyVersion !== op.taxonomyVersion;
    return {
      operationId: op.id,
      status: op.status,
      stale,
      actionable:
        (proposal?.success ||
          keywords?.success ||
          franchises?.success ||
          false) &&
        op.status === "COMPLETED" &&
        op.proposal?.status === "PENDING" &&
        !stale,
      ...(franchises?.success && !stale
        ? {
            franchiseSuggestions: franchises.data.suggestions,
            franchiseSpinOffs: franchises.data.spinOffs,
            franchiseNames: franchises.data.suggestions.map(({ name }) => name),
          }
        : {}),
      ...(task === "FRANCHISE_DISCOVERY"
        ? { dispatchStatus: op.dispatchStatus }
        : {}),
      error: op.lastErrorCode,
      proposal: proposal?.success ? proposal.data : null,
      ...(task === "KEYWORDS"
        ? { keywordProposal: keywords?.success ? keywords.data : null }
        : {}),
    };
  }
  async function decide(
    staff: StaffContext,
    input: Decision,
    requestId: string,
  ) {
    return db.$transaction(
      async (tx) => {
        const keywordMode = input.field === "keyword",
          task = keywordMode ? "KEYWORDS" : "OVERVIEW_GENRES";
        if (
          input.task !== task ||
          (keywordMode
            ? !!input.genreId || input.replaceOverview
            : !!input.keywordId)
        )
          throw new EnrichmentError("INVALID_INPUT");
        await lockTaxonomy(tx);
        const { operation: op, draft: row } = await lockOperation(
          tx,
          input.operationId,
        );
        requireEditorial(staff, row);
        if (
          op.draftId !== input.draftId ||
          row.destination !== "TITLE" ||
          row.status === "DISCARDED" ||
          row.importedTitleId
        )
          throw new EnrichmentError("NOT_FOUND");
        if (row.revision !== input.revision)
          throw new EnrichmentError("CONFLICT");
        const document = editorialDocumentSchema.parse(row.data);
        const prior = document.edits.aiReviews?.find(
          (review) => review.operationId === op.id,
        );
        if (
          op.status !== "COMPLETED" ||
          !operationRevisionCurrent(op, row.revision, row.data)
        )
          throw new EnrichmentError("CONFLICT");
        const newest = await tx.aiEnrichmentOperation.findFirst({
          where: {
            draftId: row.id,
            task,
            outputContract: editorialTasks[task].id,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        });
        if (
          newest?.id !== op.id ||
          op.outputContract !== editorialTasks[task].id ||
          op.task !== task ||
          !isReviewableEditorialPrompt(task, op.promptVersion) ||
          op.policyVersion !== editorialTasks[task].policyVersion ||
          op.outputSchemaFingerprint !==
            contractSchemaFingerprint(editorialTasks[task])
        )
          throw new EnrichmentError("CONFLICT");
        const stored = await tx.aiEnrichmentProposal.findUnique({
          where: { operationId: op.id },
        });
        if (!stored || stored.status !== "PENDING")
          throw new EnrichmentError("CONFLICT");
        const proposal = !keywordMode
          ? titleProposalSchema.parse(stored.data)
          : null;
        const keywords = keywordMode
          ? keywordProposalSchema.parse(stored.data)
          : null;
        const taxonomy = await readTaxonomy(tx);
        if (taxonomy.version !== op.taxonomyVersion)
          throw new EnrichmentError("CONFLICT");
        const review = prior ?? {
          operationId: op.id,
          revision: row.revision,
          overview: null,
          genres: [],
          keywords: [],
        };
        const edits = structuredClone(document.edits);
        if (keywordMode && keywords) {
          if (
            providerIdentityKey(keywords.identity) !==
              providerIdentityKey(document.source.title.identity) ||
            op.targetKey !== providerIdentityKey(keywords.identity)
          )
            throw new EnrichmentError("INVALID_INPUT");
          if (review.keywords.some((item) => item.id === input.keywordId))
            throw new EnrichmentError("CONFLICT");
          const suggestion = keywords.suggestions.find(
            (item) => item.id === input.keywordId,
          );
          if (
            !suggestion ||
            !revalidateKeywordSuggestion(suggestion, document, taxonomy)
          )
            throw new EnrichmentError("INVALID_INPUT");
          const selection = edits.canonicalTaxonomy ?? emptyTaxonomySelection();
          if (input.decision === "ACCEPTED")
            edits.canonicalTaxonomy = {
              ...selection,
              keywordIds: [
                ...new Set([
                  ...selection.keywordIds,
                  suggestion.id as `keywords:${string}`,
                ]),
              ],
            };
          review.keywords = [
            ...review.keywords,
            { id: suggestion.id, decision: input.decision },
          ];
        } else if (input.field === "overview" && proposal) {
          if (review.overview !== null) throw new EnrichmentError("CONFLICT");
          if (input.genreId) throw new EnrichmentError("INVALID_INPUT");
          if (input.decision === "ACCEPTED") {
            if (
              !proposal.overview.text ||
              proposal.overview.status === "INSUFFICIENT_INFORMATION"
            )
              throw new EnrichmentError("INVALID_INPUT");
            const current = edits.changes.title?.overview;
            if (
              current?.state === "known" &&
              current.value !== proposal.overview.text &&
              !input.replaceOverview
            )
              throw new EnrichmentError("CONFLICT");
            edits.changes.title = {
              ...edits.changes.title,
              overview: editorialField(
                proposal.overview.text,
                document.source.title.mappings[0]!,
              ),
            };
            edits.overviewSelection = { source: "AI", operationId: op.id };
          }
          review.overview = input.decision;
        } else if (proposal) {
          if (review.genres.some((genre) => genre.id === input.genreId))
            throw new EnrichmentError("CONFLICT");
          const suggestion = proposal.genres.suggestions.find(
            (genre) => genre.id === input.genreId,
          );
          if (!suggestion) throw new EnrichmentError("INVALID_INPUT");
          const selection = edits.canonicalTaxonomy ?? emptyTaxonomySelection();
          const anime = edits.changes.title?.isAnime;
          const adminConfirmedAnime =
            anime?.state === "known" &&
            anime.value === true &&
            anime.certainty === "PROVIDED" &&
            anime.evidence.includes("EDITORIAL_EDIT");
          const issues = taxonomySelectionIssues(
            {
              ...emptyTaxonomySelection(),
              genreIds: [suggestion.id as `genres:${string}`],
            },
            document.source.title.type,
            adminConfirmedAnime,
            taxonomy.terms,
          );
          if (issues.length) throw new EnrichmentError("INVALID_INPUT");
          if (input.decision === "ACCEPTED")
            edits.canonicalTaxonomy = {
              ...selection,
              genreIds: [
                ...new Set([
                  ...selection.genreIds,
                  suggestion.id as `genres:${string}`,
                ]),
              ],
            };
          review.genres = [
            ...review.genres.filter((genre) => genre.id !== suggestion.id),
            { id: suggestion.id, decision: input.decision },
          ];
        }
        review.revision = row.revision + 1;
        edits.aiReviews = [
          ...(edits.aiReviews ?? [])
            .filter((item) => item.operationId !== op.id)
            .slice(-99),
          review,
        ];
        const draft = await drafts.save(
          staff,
          {
            id: row.id,
            revision: row.revision,
            currentStep: row.currentStep,
            edits,
          },
          requestId,
          { transaction: tx, lockedDraft: row, taxonomy },
        );
        const resolved = keywords
          ? keywords.suggestions.every((keyword) =>
              review.keywords.some((item) => item.id === keyword.id),
            )
          : proposal &&
            (review.overview !== null || !proposal.overview.text) &&
            proposal.genres.suggestions.every((genre) =>
              review.genres.some((item) => item.id === genre.id),
            );
        if (resolved)
          await tx.aiEnrichmentProposal.update({
            where: { operationId: op.id },
            data: {
              status:
                review.overview === "ACCEPTED" ||
                review.keywords.some((item) => item.decision === "ACCEPTED") ||
                review.genres.some((genre) => genre.decision === "ACCEPTED")
                  ? "ACCEPTED"
                  : "REJECTED",
            },
          });
        await appendAuditEvent(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          action: "ai.proposal.reviewed",
          targetType: "aiEnrichmentProposal",
          targetId: stored.id,
          result: "SUCCESS",
          requestId,
          changes: {
            proposalDecision: {
              operationId: op.id,
              field: input.field,
              genreId: input.genreId ?? null,
              ...(keywordMode ? { keywordId: input.keywordId ?? null } : {}),
              decision: input.decision,
            },
          },
        });
        return draft;
      },
      { timeout: 15000 },
    );
  }
  return { latest, decide };
}

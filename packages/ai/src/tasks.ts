import {
  franchiseMessages,
  franchiseProposalSchema,
  validateFranchiseProposal,
} from "./franchise-proposal.ts";
import { z } from "zod";
import type { EnrichmentContract, Operation } from "./repository.ts";
import type { EditorialDocument } from "@townhawll/content/editorial-contracts";
import { taxonomySnapshotSchema } from "@townhawll/content/taxonomy";
import { titleProposalSchema, type EditorialTask } from "./title-proposal.ts";
import { titleMessages, validateTitleProposal } from "./title-enrichment.ts";
import {
  keywordResponseSchema,
  keywordProposalSchema,
} from "./keyword-proposal.ts";
import {
  keywordMessages,
  validateKeywordProposal,
} from "./keyword-enrichment.ts";

const generationSnapshotSchema = taxonomySnapshotSchema.extend({
  terms: z
    .array(
      taxonomySnapshotSchema.shape.terms.element.omit({
        databaseId: true,
        mergedIntoId: true,
      }),
    )
    .max(20000),
});

export interface EnrichmentTaskDefinition extends EnrichmentContract {
  task: Operation["task"];
  messages: (
    document: EditorialDocument,
    operation: Operation,
  ) => { role: "system" | "user"; content: string }[];
  validateResult?: (
    result: unknown,
    document: EditorialDocument,
    operation: Operation,
  ) => unknown;
}
/** Small operational connectivity check, separate from editorial proposals. */
export const connectivityTask = {
  id: "connectivity.v1",
  promptVersion: "connectivity.v1",
  policyVersion: "connectivity.v1",
  task: "OVERVIEW_GENRES",
  schema: z.strictObject({ ok: z.literal(true) }),
  messages: () => [
    {
      role: "user",
      content:
        'Return exactly {"ok":true} to confirm structured generation is available.',
    },
  ],
} satisfies EnrichmentTaskDefinition;

const previousOverviewPrompt = "overview-genres.v4";
export const overviewGenresTask: EnrichmentTaskDefinition = {
  id: "overview-genres.v1",
  promptVersion: "overview-genres.v5",
  policyVersion: "grounded-editorial.v1",
  task: "OVERVIEW_GENRES",
  schema: titleProposalSchema,
  messages: (document, operation) =>
    titleMessages(
      document,
      generationSnapshotSchema.parse(operation.taxonomySnapshot),
      operation.promptVersion === "overview-genres.v1"
        ? "legacy"
        : operation.promptVersion === "overview-genres.v2"
          ? "previous"
          : operation.promptVersion === "overview-genres.v3"
            ? "v3"
            : operation.promptVersion === previousOverviewPrompt
              ? "v4"
              : "current",
    ),
  validateResult: (result, document, operation) =>
    validateTitleProposal(
      result,
      document,
      generationSnapshotSchema.parse(operation.taxonomySnapshot),
      operation.promptVersion === overviewGenresTask.promptVersion ||
        operation.promptVersion === previousOverviewPrompt,
    ),
};

// Already queued operations keep the prompt recorded in their receipt.
const priorOverviewGenresTasks = [
  "overview-genres.v1",
  "overview-genres.v2",
  "overview-genres.v3",
  previousOverviewPrompt,
].map((promptVersion) => ({ ...overviewGenresTask, promptVersion }));

export function isReviewableEditorialPrompt(
  task: EditorialTask,
  version: string,
) {
  return (
    version === editorialTasks[task].promptVersion ||
    (task === "OVERVIEW_GENRES" && version === previousOverviewPrompt)
  );
}

export const keywordsTask: EnrichmentTaskDefinition = {
  id: "discovery-keywords.v1",
  promptVersion: "discovery-keywords.v2",
  policyVersion: "editorial-keywords.v2",
  task: "KEYWORDS",
  schema: keywordResponseSchema,
  proposalSchema: keywordProposalSchema,
  messages: (document, operation) =>
    keywordMessages(
      document,
      generationSnapshotSchema.parse(operation.taxonomySnapshot),
      operation.promptVersion === keywordsTask.promptVersion,
    ),
  validateResult: (raw, document, operation) =>
    validateKeywordProposal(
      raw,
      document,
      generationSnapshotSchema.parse(operation.taxonomySnapshot),
    ),
};
const priorKeywordsTask = {
  ...keywordsTask,
  promptVersion: "discovery-keywords.v1",
};
const franchiseTask: EnrichmentTaskDefinition = {
  id: "franchise-discovery.v3",
  promptVersion: "franchise-discovery.v4",
  policyVersion: "franchise-search.v4",
  task: "FRANCHISE_DISCOVERY",
  schema: franchiseProposalSchema,
  messages: (document) => franchiseMessages(document),
  validateResult: validateFranchiseProposal,
};
const priorFranchiseTask: EnrichmentTaskDefinition = {
  ...franchiseTask,
  promptVersion: "franchise-discovery.v3",
  policyVersion: "franchise-search.v3",
  messages: (document) => franchiseMessages(document, true),
};
export const editorialTasks = {
  OVERVIEW_GENRES: overviewGenresTask,
  KEYWORDS: keywordsTask,
  FRANCHISE_DISCOVERY: franchiseTask,
} as const;

export function resolveEnrichmentTask(
  operation: Pick<
    Operation,
    "task" | "outputContract" | "promptVersion" | "policyVersion"
  >,
): EnrichmentTaskDefinition | null {
  return (
    [
      overviewGenresTask,
      ...priorOverviewGenresTasks,
      keywordsTask,
      priorKeywordsTask,
      franchiseTask,
      priorFranchiseTask,
      connectivityTask,
    ].find(
      (task) =>
        operation.task === task.task &&
        operation.outputContract === task.id &&
        operation.promptVersion === task.promptVersion &&
        operation.policyVersion === task.policyVersion,
    ) ?? null
  );
}

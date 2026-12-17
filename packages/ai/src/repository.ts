import { z } from "zod";
import type { Prisma } from "@townhawll/db";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import { appendAuditEvent } from "@townhawll/audit/server";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  editorialDocumentSchema,
  editorialEditsSchema,
} from "@townhawll/content/editorial-contracts";
import {
  generationTaxonomySnapshot,
  type GenerationTaxonomySnapshot,
} from "@townhawll/content/taxonomy";
import {
  readTaxonomy,
  lockTaxonomy,
} from "@townhawll/content/taxonomy-repository";
import {
  groqSettingsSchema,
  groqRoutingPolicySchema,
  type GroqSettings,
  type GroqRoutingPolicy,
} from "@townhawll/config/groq-env";
import {
  enrichmentRequestSchema,
  versionLabel,
  EnrichmentError,
} from "./contracts.ts";
import { fingerprint, contractSchemaFingerprint } from "./fingerprints.ts";

export interface EnrichmentConfiguration {
  settings: GroqSettings;
  routing?: GroqRoutingPolicy;
}
export function operationRoutingPolicy(
  operation: Pick<
    Operation,
    "configuration" | "requestedCredentialId" | "task"
  >,
): GroqRoutingPolicy {
  const value = z
    .object({ routing: groqRoutingPolicySchema.optional() })
    .parse(operation.configuration);
  // Historical intents retain their explicit assignment; new intents always store a routing policy.
  return (
    value.routing ?? {
      workload: operation.task,
      ...(operation.requestedCredentialId
        ? { credentialIds: [operation.requestedCredentialId] }
        : {}),
    }
  );
}
export type Database = typeof import("@townhawll/db").db;
export type Tx = Prisma.TransactionClient;
export type Operation = Prisma.AiEnrichmentOperationGetPayload<
  Record<string, never>
>;
export type DraftRow = Prisma.EditorialImportDraftGetPayload<
  Record<string, never>
>;
/** Overview, genre and keyword evidence comes from the immutable draft source. */
export function operationRevisionCurrent(
  operation: Pick<
    Operation,
    "id" | "draftRevision" | "task" | "outputContract"
  >,
  revision: number,
  data: unknown,
) {
  if (operation.draftRevision === revision) return true;
  if (operation.draftRevision > revision) return false;
  if (
    (operation.task === "OVERVIEW_GENRES" &&
      operation.outputContract === "overview-genres.v1") ||
    (operation.task === "KEYWORDS" &&
      operation.outputContract === "discovery-keywords.v1")
  )
    return true;
  if (
    operation.task !== "FRANCHISE_DISCOVERY" ||
    operation.outputContract !== "franchise-discovery.v3"
  )
    return false;
  const envelope = z
    .object({
      edits: z.object({ aiReviews: editorialEditsSchema.shape.aiReviews }),
    })
    .safeParse(data);
  return (
    envelope.success &&
    !!envelope.data.edits.aiReviews?.some(
      (review) =>
        review.operationId === operation.id && review.revision === revision,
    )
  );
}
export interface EnrichmentContract<T = unknown> {
  proposalSchema?: z.ZodType;
  id: string;
  promptVersion: string;
  policyVersion: string;
  schema: z.ZodType<T>;
}
export function requireEditorialPermission(staff: StaffContext) {
  if (
    staff.accountStatus !== "ACTIVE" ||
    !hasPermission(staff.roles, PERMISSION.CONTENT_CREATE) ||
    !hasPermission(staff.roles, PERMISSION.AI_VERIFY)
  )
    throw new EnrichmentError("FORBIDDEN");
}
export function requireEditorial(
  staff: StaffContext,
  draft: Pick<DraftRow, "creatorId">,
) {
  requireEditorialPermission(staff);
  if (
    staff.userId !== draft.creatorId &&
    !hasPermission(staff.roles, PERMISSION.CONTENT_OVERRIDE)
  )
    throw new EnrichmentError("NOT_FOUND");
}
export async function lockDraft(tx: Tx, draftId: string) {
  await tx.$queryRaw`SELECT id FROM editorial_import_drafts WHERE id=${draftId}::uuid FOR UPDATE`;
  const draft = await tx.editorialImportDraft.findUnique({
    where: { id: draftId },
  });
  if (!draft) throw new EnrichmentError("NOT_FOUND");
  return draft;
}
export async function lockOperation(tx: Tx, operationId: string) {
  const initial = await tx.aiEnrichmentOperation.findUnique({
    where: { id: operationId },
  });
  if (!initial) throw new EnrichmentError("NOT_FOUND");
  const draft = await lockDraft(tx, initial.draftId);
  await tx.$queryRaw`SELECT id FROM ai_enrichment_operations WHERE id=${operationId}::uuid FOR UPDATE`;
  return {
    operation: await tx.aiEnrichmentOperation.findUniqueOrThrow({
      where: { id: operationId },
    }),
    draft,
  };
}
export function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
function contractLabels(contract: EnrichmentContract) {
  for (const value of [
    contract.id,
    contract.promptVersion,
    contract.policyVersion,
  ])
    if (!versionLabel.safeParse(value).success)
      throw new EnrichmentError("INVALID_INPUT");
}

/** Transaction-compatible intent creation, for future draft + outbox commits. No network calls. */
export async function requestEnrichmentIntent<T>(
  tx: Tx,
  staff: StaffContext,
  raw: unknown,
  contract: EnrichmentContract<T>,
  configuration: EnrichmentConfiguration,
  requestId: string,
  writeAudit: typeof appendAuditEvent = appendAuditEvent,
) {
  const parsed = enrichmentRequestSchema.safeParse(raw);
  if (!parsed.success || !/^[A-Za-z0-9_-]{8,128}$/.test(requestId))
    throw new EnrichmentError("INVALID_INPUT");
  contractLabels(contract);
  const input = parsed.data;
  // Taxonomy saves lock taxonomy before draft: keep the same ordering for combined intents.
  await lockTaxonomy(tx);
  const draft = await lockDraft(tx, input.draftId);
  requireEditorial(staff, draft);
  if (
    draft.status === "DISCARDED" ||
    draft.importedTitleId ||
    draft.destination !== "TITLE"
  )
    throw new EnrichmentError("NOT_FOUND");
  const document = editorialDocumentSchema.safeParse(draft.data);
  if (!document.success) throw new EnrichmentError("INVALID_INPUT");
  const source = document.data.source;
  const titleIdentity = source.title.identity;
  let target = titleIdentity;
  if (input.task === "BIOGRAPHY_RESEARCH") {
    if (!input.personIdentity || input.personIdentity.entity !== "person")
      throw new EnrichmentError("INVALID_INPUT");
    const people = source.people;
    if (
      !people.some(
        (p) =>
          providerIdentityKey(p.identity) ===
          providerIdentityKey(input.personIdentity!),
      )
    )
      throw new EnrichmentError("INVALID_INPUT");
    target = input.personIdentity;
  } else if (input.personIdentity) throw new EnrichmentError("INVALID_INPUT");
  const settings = groqSettingsSchema.safeParse(configuration.settings);
  const routing = groqRoutingPolicySchema.safeParse({
    ...configuration.routing,
    workload: input.task,
  });
  if (!settings.success || !routing.success)
    throw new EnrichmentError("INVALID_INPUT");
  const config = { ...settings.data, routing: routing.data };
  const configurationFingerprint = fingerprint(config);
  const schemaFingerprint = contractSchemaFingerprint(contract);
  const replay = await tx.aiEnrichmentOperation.findUnique({
    where: {
      actorId_idempotencyKey: {
        actorId: staff.userId,
        idempotencyKey: input.idempotencyKey,
      },
    },
  });
  if (replay) {
    if (
      replay.draftId !== input.draftId ||
      replay.draftRevision !== input.revision ||
      replay.task !== input.task ||
      replay.targetKey !== providerIdentityKey(target) ||
      replay.configurationFingerprint !== configurationFingerprint ||
      replay.promptVersion !== contract.promptVersion ||
      replay.policyVersion !== contract.policyVersion ||
      replay.outputContract !== contract.id ||
      replay.outputSchemaFingerprint !== schemaFingerprint
    )
      throw new EnrichmentError("CONFLICT");
    // Return the original immutable intent even when its draft/taxonomy has since changed.
    // Claim/proposal eligibility is checked separately; replay does not make old output actionable.
    return { operation: replay, replayed: true };
  }
  if (draft.revision !== input.revision) throw new EnrichmentError("CONFLICT");
  const inputFingerprint = fingerprint({
    data: draft.data,
    draftRevision: draft.revision,
  });
  let taxonomy: GenerationTaxonomySnapshot | null = null;
  if (input.task === "OVERVIEW_GENRES" || input.task === "KEYWORDS") {
    taxonomy = generationTaxonomySnapshot(
      await readTaxonomy(tx),
      draft.titleType,
      document.data.edits.changes.title?.isAnime?.state === "known" &&
        document.data.edits.changes.title.isAnime.value === true,
    );
    if (Buffer.byteLength(JSON.stringify(taxonomy)) > 256 * 1024)
      throw new EnrichmentError("INVALID_INPUT");
  }
  const context = {
    draftId: draft.id,
    task: input.task,
    targetKey: providerIdentityKey(target),
    inputFingerprint,
    configurationFingerprint,
    promptVersion: contract.promptVersion,
    policyVersion: contract.policyVersion,
    outputContract: contract.id,
    outputSchemaFingerprint: schemaFingerprint,
    taxonomyVersion: taxonomy?.version ?? null,
  };
  const reuseFingerprint = fingerprint(context);
  const active = await tx.aiEnrichmentOperation.findFirst({
    where: { reuseFingerprint, status: { in: ["PENDING", "RUNNING"] } },
  });
  if (active) throw new EnrichmentError("ACTIVE_OPERATION");
  const operation = await tx.aiEnrichmentOperation.create({
    data: {
      ...context,
      actorId: staff.userId,
      draftRevision: draft.revision,
      targetIdentity: json(target),
      configuration: json(config),
      reuseFingerprint,
      ...(taxonomy ? { taxonomySnapshot: json(taxonomy) } : {}),
      idempotencyKey: input.idempotencyKey,
      model: config.model,
      requestedCredentialId:
        config.routing.credentialIds?.length === 1
          ? config.routing.credentialIds[0]!
          : null,
      requestId,
    },
  });
  await writeAudit(tx, {
    actorId: staff.userId,
    actorRoles: [...staff.roles],
    action: "ai.enrichment.requested",
    targetType: "aiEnrichmentOperation",
    targetId: operation.id,
    result: "SUCCESS",
    requestId,
    changes: {
      enrichment: {
        operationId: operation.id,
        draftId: draft.id,
        task: operation.task,
        model: operation.model,
        credentialId: operation.requestedCredentialId,
      },
    },
  });
  return { operation, replayed: false };
}

export function createEnrichmentRepository(
  db: Database,
  writeAudit: typeof appendAuditEvent = appendAuditEvent,
) {
  return {
    request<T>(
      staff: StaffContext,
      input: unknown,
      contract: EnrichmentContract<T>,
      configuration: EnrichmentConfiguration,
      requestId: string,
    ) {
      return db.$transaction(
        (tx) =>
          requestEnrichmentIntent(
            tx,
            staff,
            input,
            contract,
            configuration,
            requestId,
            writeAudit,
          ),
        { timeout: 15000 },
      );
    },
    async cancel(
      staff: StaffContext,
      id: string,
      requestId: string,
      reason: string,
    ) {
      if (
        !z.uuid().safeParse(id).success ||
        !/^[A-Za-z0-9_-]{8,128}$/.test(requestId) ||
        reason.trim().length < 10 ||
        reason.length > 500
      )
        throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const { operation, draft } = await lockOperation(tx, id);
        const technicalCancel =
          hasPermission(staff.roles, PERMISSION.OPERATIONS_CANCEL_JOB) &&
          hasPermission(staff.roles, PERMISSION.AI_MANAGE);
        if (staff.accountStatus !== "ACTIVE")
          throw new EnrichmentError("FORBIDDEN");
        if (!technicalCancel) requireEditorial(staff, draft);
        if (operation.status === "CANCELLED") return operation;
        if (!["PENDING", "RUNNING"].includes(operation.status))
          throw new EnrichmentError("CONFLICT");
        const changed = await tx.aiEnrichmentOperation.update({
          where: { id },
          data: {
            status: "CANCELLED",
            completedAt: new Date(),
            leaseExpiresAt: null,
          },
        });
        await writeAudit(tx, {
          actorId: staff.userId,
          actorRoles: [...staff.roles],
          action: "ai.enrichment.cancelled",
          targetType: "aiEnrichmentOperation",
          targetId: id,
          requestId,
          reason,
          result: "SUCCESS",
          changes: {
            enrichment: {
              operationId: id,
              draftId: operation.draftId,
              task: operation.task,
              model: operation.model,
              credentialId: operation.requestedCredentialId,
            },
            status: {
              before: operation.status === "RUNNING" ? "RUNNING" : "PENDING",
              after: "CANCELLED",
            },
          },
        });
        return changed;
      });
    },
    /** Exact compatibility only; no name matching, and callers must recheck draft/taxonomy before use. */
    findCompatibleResult(reuseFingerprint: string) {
      if (!/^[a-f0-9]{64}$/.test(reuseFingerprint))
        throw new EnrichmentError("INVALID_INPUT");
      return db.aiEnrichmentOperation.findFirst({
        where: {
          reuseFingerprint,
          status: "COMPLETED",
          proposal: { status: "PENDING" },
        },
        orderBy: { completedAt: "desc" },
        include: { proposal: true },
      });
    },
    async inspect(staff: StaffContext, id: string) {
      if (!z.uuid().safeParse(id).success)
        throw new EnrichmentError("INVALID_INPUT");
      const row = await db.aiEnrichmentOperation.findUnique({
        where: { id },
        include: {
          draft: { select: { creatorId: true, revision: true, status: true } },
        },
      });
      if (!row) throw new EnrichmentError("NOT_FOUND");
      if (
        staff.accountStatus !== "ACTIVE" ||
        !hasPermission(staff.roles, PERMISSION.AI_READ)
      )
        throw new EnrichmentError("FORBIDDEN");
      if (!hasPermission(staff.roles, PERMISSION.OPERATIONS_READ))
        requireEditorial(staff, row.draft);
      // Safe monitoring metadata, never source documents, taxonomy snapshots or proposal text.
      return {
        id: row.id,
        draftId: row.draftId,
        task: row.task,
        actorId: row.actorId,
        status: row.status,
        draftRevision: row.draftRevision,
        model: row.model,
        requestedCredentialId: row.requestedCredentialId,
        attemptCount: row.attemptCount,
        dispatchStatus: row.dispatchStatus,
        createdAt: row.createdAt,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        lastErrorCode: row.lastErrorCode,
        failureRetryable: row.failureRetryable,
        stale:
          row.draft.revision !== row.draftRevision ||
          row.draft.status === "DISCARDED",
      };
    },
    async proposal(staff: StaffContext, id: string) {
      if (!z.uuid().safeParse(id).success)
        throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const { operation, draft } = await lockOperation(tx, id);
        requireEditorial(staff, draft);
        if (draft.status === "DISCARDED")
          throw new EnrichmentError("NOT_FOUND");
        const proposal = await tx.aiEnrichmentProposal.findUnique({
          where: { operationId: id },
        });
        if (!proposal) return null;
        const currentTaxonomy = operation.taxonomyVersion
          ? (await readTaxonomy(tx)).version
          : null;
        return {
          proposal,
          actionable:
            operation.status === "COMPLETED" &&
            proposal.status === "PENDING" &&
            draft.revision === operation.draftRevision &&
            currentTaxonomy === operation.taxonomyVersion,
        };
      });
    },
  };
}

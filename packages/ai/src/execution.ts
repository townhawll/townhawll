import {
  loadGroqEnvironment,
  type GroqCredentialMetadata,
} from "@townhawll/config/groq-env";
import { eligibleGroqCredentials } from "@townhawll/integrations/groq";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  groqAttemptStartSchema,
  groqAttemptReceiptSchema,
  type GroqAttemptStart,
  type GroqAttemptReceipt,
} from "@townhawll/integrations/groq-contracts";
import { readTaxonomy } from "@townhawll/content/taxonomy-repository";
import {
  executionLeaseSchema,
  operationFailureSchema,
  EnrichmentError,
  type ExecutionLease,
} from "./contracts.ts";
import {
  fingerprint,
  canonicalJson,
  contractSchemaFingerprint,
} from "./fingerprints.ts";
import {
  lockOperation,
  json,
  type Database,
  type Tx,
  type EnrichmentContract,
  type Operation,
  operationRoutingPolicy,
  operationRevisionCurrent,
} from "./repository.ts";

const uuid = (id: string) => {
  if (!z.uuid().safeParse(id).success)
    throw new EnrichmentError("INVALID_INPUT");
};
async function databaseNow(tx: Tx) {
  const rows = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  return rows[0]!.now;
}
function leaseDuration(ms: number) {
  if (!Number.isInteger(ms) || ms < 1000 || ms > 120000)
    throw new EnrichmentError("INVALID_INPUT");
  return ms;
}
async function leased(tx: Tx, raw: ExecutionLease, serviceId: string) {
  const parsed = executionLeaseSchema.safeParse(raw);
  if (!parsed.success) throw new EnrichmentError("INVALID_INPUT");
  const state = await lockOperation(tx, parsed.data.operationId),
    now = await databaseNow(tx),
    op = state.operation;
  if (
    op.status !== "RUNNING" ||
    op.leaseToken !== raw.token ||
    op.leaseEpoch !== raw.epoch ||
    op.executionService !== serviceId ||
    !op.leaseExpiresAt ||
    op.leaseExpiresAt <= now
  )
    throw new EnrichmentError("LEASE_LOST");
  return { ...state, now };
}
const stillCurrent = (
  op: Operation,
  draft: {
    status: string;
    destination: string;
    revision: number;
    data: unknown;
  },
) =>
  draft.status !== "DISCARDED" &&
  draft.destination === "TITLE" &&
  operationRevisionCurrent(op, draft.revision, draft.data);

/** Bind only in a trusted server/worker composition root. This is not an admin/API authentication method. */
export function createEnrichmentExecution(
  db: Database,
  identity: { serviceId: string },
  dependencies: { credentials?: () => readonly GroqCredentialMetadata[] } = {},
) {
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(identity.serviceId))
    throw new EnrichmentError("INVALID_INPUT");
  const serviceId = identity.serviceId;
  return {
    async claim(
      operationId: string,
      durationMs = 60000,
    ): Promise<ExecutionLease | null> {
      uuid(operationId);
      leaseDuration(durationMs);
      return db.$transaction(async (tx) => {
        const { operation: op, draft } = await lockOperation(tx, operationId),
          now = await databaseNow(tx);
        if (!["PENDING", "RUNNING"].includes(op.status)) return null;
        if (op.nextDispatchAt > now) return null;
        if (
          op.status === "RUNNING" &&
          op.leaseExpiresAt &&
          op.leaseExpiresAt > now
        )
          return null;
        if (!stillCurrent(op, draft)) {
          await tx.aiEnrichmentOperation.update({
            where: { id: op.id },
            data: {
              status: draft.status === "DISCARDED" ? "CANCELLED" : "FAILED",
              completedAt: now,
              leaseExpiresAt: null,
              lastErrorCode:
                draft.status === "DISCARDED"
                  ? "DRAFT_DISCARDED"
                  : "STALE_INPUT",
            },
          });
          return null;
        }
        const pending = await tx.aiProviderAttempt.findMany({
          where: {
            operationId,
            status: { in: ["STARTED", "UNKNOWN", "SUCCEEDED"] },
          },
        });
        if (pending.length) {
          await tx.aiProviderAttempt.updateMany({
            where: { operationId, status: "STARTED" },
            data: { status: "UNKNOWN", outcomeUncertain: true },
          });
          await tx.aiEnrichmentOperation.update({
            where: { id: op.id },
            data: {
              status: "FAILED",
              completedAt: now,
              leaseExpiresAt: null,
              lastErrorCode: "UNCERTAIN_EXECUTION",
              failureRetryable: false,
            },
          });
          return null; // Do not blindly rebill an LLM after a lost receipt/result.
        }
        const failedReceipt = await tx.aiProviderAttempt.findFirst({
          where: { operationId, status: "FAILED" },
          orderBy: { sequence: "desc" },
        });
        if (failedReceipt) {
          // A received, durably recorded refusal/5xx is safe to retry. Unknown
          // provider outcomes and semantic failures remain terminal below.
          if (
            failedReceipt.retryable &&
            !failedReceipt.outcomeUncertain &&
            ["RATE_LIMIT", "UNAVAILABLE"].includes(
              failedReceipt.errorCode ?? "",
            ) &&
            op.attemptCount < 5
          ) {
            const retryAt = new Date(
              (failedReceipt.finishedAt ?? now).getTime() +
                Math.min(failedReceipt.retryAfterMs ?? 1000, 86400000),
            );
            if (retryAt > now) {
              await tx.aiEnrichmentOperation.update({
                where: { id: op.id },
                data: {
                  leaseToken: null,
                  leaseExpiresAt: null,
                  executionService: null,
                  dispatchStatus: "PENDING",
                  dispatchLeaseUntil: null,
                  nextDispatchAt: retryAt,
                  lastErrorCode: failedReceipt.errorCode,
                  failureRetryable: true,
                },
              });
              return null;
            }
          } else {
            await tx.aiEnrichmentOperation.update({
              where: { id: op.id },
              data: {
                status: "FAILED",
                completedAt: now,
                leaseExpiresAt: null,
                lastErrorCode: failedReceipt.errorCode,
                failureRetryable: failedReceipt.retryable,
                retryAfterMs: failedReceipt.retryAfterMs,
              },
            });
            return null;
          }
        }
        if (op.attemptCount >= 5 || op.leaseEpoch >= 8) {
          await tx.aiEnrichmentOperation.update({
            where: { id: op.id },
            data: {
              status: "FAILED",
              completedAt: now,
              leaseExpiresAt: null,
              lastErrorCode:
                op.attemptCount >= 5 ? "ATTEMPT_LIMIT" : "DELIVERY_EXHAUSTED",
            },
          });
          return null;
        }
        const token = randomUUID(),
          epoch = op.leaseEpoch + 1;
        await tx.aiEnrichmentOperation.update({
          where: { id: op.id },
          data: {
            status: "RUNNING",
            leaseToken: token,
            leaseEpoch: epoch,
            leaseExpiresAt: new Date(now.getTime() + durationMs),
            executionService: serviceId,
            startedAt: op.startedAt ?? now,
          },
        });
        return { operationId, token, epoch };
      });
    },
    async renew(lease: ExecutionLease, durationMs = 60000) {
      leaseDuration(durationMs);
      return db.$transaction(async (tx) => {
        const { operation, draft, now } = await leased(tx, lease, serviceId);
        if (!stillCurrent(operation, draft))
          throw new EnrichmentError("CONFLICT");
        await tx.aiEnrichmentOperation.update({
          where: { id: operation.id },
          data: { leaseExpiresAt: new Date(now.getTime() + durationMs) },
        });
      });
    },
    async beginAttempt(lease: ExecutionLease, raw: GroqAttemptStart) {
      const input = groqAttemptStartSchema.safeParse(raw);
      if (!input.success) throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const { operation: op, draft } = await leased(tx, lease, serviceId),
          a = input.data;
        if (!stillCurrent(op, draft)) throw new EnrichmentError("CONFLICT");
        if (
          a.model !== op.model ||
          !eligibleGroqCredentials(
            (
              dependencies.credentials ??
              (() => loadGroqEnvironment().credentials)
            )(),
            operationRoutingPolicy(op),
          ).some(
            (c) =>
              c.id === a.credentialId &&
              c.organizationId === a.organizationId &&
              (c.projectId ?? null) === a.projectId,
          ) ||
          op.attemptCount >= 5
        )
          throw new EnrichmentError("INVALID_INPUT");
        const prior = await tx.aiProviderAttempt.findUnique({
          where: { id: a.id },
        });
        if (prior) throw new EnrichmentError("RECEIPT_CONFLICT"); // Starting twice must not authorize sending twice.
        if (
          await tx.aiProviderAttempt.count({
            where: {
              operationId: op.id,
              status: { in: ["STARTED", "UNKNOWN"] },
            },
          })
        )
          throw new EnrichmentError("CONFLICT");
        const attempt = await tx.aiProviderAttempt.create({
          data: {
            id: a.id,
            operationId: op.id,
            sequence: op.attemptCount + 1,
            leaseEpoch: lease.epoch,
            provider: "GROQ",
            model: a.model,
            credentialId: a.credentialId,
            organizationId: a.organizationId,
            projectId: a.projectId,
            requestId: a.requestId,
            startedAt: new Date(a.startedAt),
          },
        });
        await tx.aiEnrichmentOperation.update({
          where: { id: op.id },
          data: { attemptCount: { increment: 1 } },
        });
        return attempt;
      });
    },
    async recordReceipt(lease: ExecutionLease, raw: GroqAttemptReceipt) {
      if (!executionLeaseSchema.safeParse(lease).success)
        throw new EnrichmentError("INVALID_INPUT");
      const input = groqAttemptReceiptSchema.safeParse(raw);
      if (!input.success) throw new EnrichmentError("INVALID_INPUT");
      const receipt = input.data,
        receiptFingerprint = fingerprint(receipt);
      return db.$transaction(async (tx) => {
        // Late receipts remain valuable for usage accounting even after cancellation or fencing.
        await lockOperation(tx, lease.operationId);
        const a = await tx.aiProviderAttempt.findUnique({
          where: { id: receipt.id },
        });
        if (
          !a ||
          a.operationId !== lease.operationId ||
          a.leaseEpoch !== lease.epoch ||
          a.credentialId !== receipt.credentialId ||
          a.organizationId !== receipt.organizationId ||
          a.projectId !== receipt.projectId ||
          a.model !== receipt.model ||
          a.requestId !== receipt.requestId ||
          a.startedAt.toISOString() !== receipt.startedAt
        )
          throw new EnrichmentError("RECEIPT_CONFLICT");
        if (a.receiptFingerprint) {
          if (a.receiptFingerprint !== receiptFingerprint)
            throw new EnrichmentError("RECEIPT_CONFLICT");
          return a;
        }
        return tx.aiProviderAttempt.update({
          where: { id: a.id },
          data: {
            status: receipt.status,
            finishedAt: new Date(receipt.finishedAt),
            durationMs: receipt.durationMs,
            httpStatus: receipt.httpStatus,
            errorCode: receipt.errorCode,
            retryable: receipt.retryable,
            retryAfterMs: receipt.retryAfterMs,
            providerRequestId: receipt.providerRequestId,
            ...(receipt.cooldown ? { cooldown: json(receipt.cooldown) } : {}),
            outcomeUncertain: receipt.outcomeUncertain,
            receiptFingerprint,
            ...receipt.usage,
          },
        });
      });
    },
    async complete<T>(
      lease: ExecutionLease,
      output: unknown,
      contract: EnrichmentContract<T>,
    ) {
      if (!executionLeaseSchema.safeParse(lease).success)
        throw new EnrichmentError("INVALID_INPUT");
      const validated = (contract.proposalSchema ?? contract.schema).safeParse(
        output,
      );
      if (!validated.success) throw new EnrichmentError("INVALID_INPUT");
      const serialized = canonicalJson(validated.data);
      if (Buffer.byteLength(serialized) > 60000)
        throw new EnrichmentError("INVALID_INPUT");
      const dataFingerprint = fingerprint(validated.data);
      return db.$transaction(async (tx) => {
        const { operation: op, draft } = await lockOperation(
            tx,
            lease.operationId,
          ),
          now = await databaseNow(tx);
        if (
          op.leaseToken !== lease.token ||
          op.leaseEpoch !== lease.epoch ||
          op.executionService !== serviceId
        )
          throw new EnrichmentError("LEASE_LOST");
        if (
          op.outputContract !== contract.id ||
          op.outputSchemaFingerprint !== contractSchemaFingerprint(contract) ||
          op.promptVersion !== contract.promptVersion ||
          op.policyVersion !== contract.policyVersion
        )
          throw new EnrichmentError("CONFLICT");
        if (op.status === "COMPLETED") {
          const previous = await tx.aiEnrichmentProposal.findUniqueOrThrow({
            where: { operationId: op.id },
          });
          if (previous.dataFingerprint !== dataFingerprint)
            throw new EnrichmentError("CONFLICT");
          return previous;
        }
        if (
          op.status !== "RUNNING" ||
          !op.leaseExpiresAt ||
          op.leaseExpiresAt <= now
        )
          throw new EnrichmentError("LEASE_LOST");
        if (draft.status === "DISCARDED") {
          await tx.aiEnrichmentOperation.update({
            where: { id: op.id },
            data: {
              status: "CANCELLED",
              completedAt: now,
              leaseExpiresAt: null,
              lastErrorCode: "DRAFT_DISCARDED",
            },
          });
          return null;
        }
        const lastAttempt = await tx.aiProviderAttempt.findFirst({
          where: { operationId: op.id },
          orderBy: { sequence: "desc" },
        });
        if (
          !lastAttempt ||
          lastAttempt.status !== "SUCCEEDED" ||
          lastAttempt.leaseEpoch !== lease.epoch ||
          lastAttempt.outcomeUncertain
        )
          throw new EnrichmentError("CONFLICT");
        const currentTaxonomy = op.taxonomyVersion
          ? (await readTaxonomy(tx)).version
          : null;
        const stale =
          !stillCurrent(op, draft) || currentTaxonomy !== op.taxonomyVersion;
        const proposal = await tx.aiEnrichmentProposal.create({
          data: {
            operationId: op.id,
            outputContract: contract.id,
            data: json(validated.data),
            dataFingerprint,
            status: stale ? "STALE" : "PENDING",
            evidenceReferences: [
              `draft:${op.draftId}:revision:${op.draftRevision}`,
              op.targetKey,
              `input:${op.inputFingerprint}`,
            ],
          },
        });
        await tx.aiEnrichmentOperation.update({
          where: { id: op.id },
          data: { status: "COMPLETED", completedAt: now, leaseExpiresAt: null },
        });
        return proposal;
      });
    },
    async fail(lease: ExecutionLease, raw: unknown) {
      const failure = operationFailureSchema.safeParse(raw);
      if (!failure.success) throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const { operation, now } = await leased(tx, lease, serviceId);
        await tx.aiEnrichmentOperation.update({
          where: { id: operation.id },
          data: {
            status: "FAILED",
            completedAt: now,
            leaseExpiresAt: null,
            lastErrorCode: failure.data.code,
            failureRetryable: failure.data.retryable,
            retryAfterMs: failure.data.retryAfterMs,
          },
        });
      });
    },
    /** Deferred execution keeps its durable intent, but releases ownership and creates fresh dispatch work. */
    async defer(lease: ExecutionLease, raw: unknown, delayMs: number) {
      const failure = operationFailureSchema.safeParse(raw);
      if (
        !failure.success ||
        !Number.isSafeInteger(delayMs) ||
        delayMs < 1000 ||
        delayMs > 86400000
      )
        throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const { operation, draft, now } = await leased(tx, lease, serviceId);
        const current = stillCurrent(operation, draft);
        const exhausted =
          operation.leaseEpoch >= 8 || operation.attemptCount >= 5;
        const updated = await tx.aiEnrichmentOperation.update({
          where: { id: operation.id },
          data: {
            ...(!current
              ? {
                  status: draft.status === "DISCARDED" ? "CANCELLED" : "FAILED",
                  lastErrorCode:
                    draft.status === "DISCARDED"
                      ? "DRAFT_DISCARDED"
                      : "STALE_INPUT",
                  completedAt: now,
                }
              : exhausted
                ? {
                    status: "FAILED",
                    lastErrorCode: "DELIVERY_EXHAUSTED",
                    completedAt: now,
                  }
                : {
                    dispatchStatus: "PENDING",
                    dispatchToken: null,
                    dispatchLeaseUntil: null,
                    nextDispatchAt: new Date(now.getTime() + delayMs),
                    lastErrorCode: failure.data.code,
                  }),
            leaseToken: null,
            leaseExpiresAt: null,
            executionService: null,
            failureRetryable: current && !exhausted,
            retryAfterMs: failure.data.retryAfterMs,
          },
        });
        return updated.status;
      });
    },
    /** Claim durable outbox entries; publish only IDs AFTER this transaction, then acknowledge. */
    async claimDispatch(limit = 10, durationMs = 30000, operationId?: string) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 25)
        throw new EnrichmentError("INVALID_INPUT");
      leaseDuration(durationMs);
      if (operationId) uuid(operationId);
      return db.$transaction(async (tx) => {
        const now = await databaseNow(tx);
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM ai_enrichment_operations
          WHERE status IN ('PENDING','RUNNING') AND next_dispatch_at<=${now}
          AND (${operationId ?? null}::uuid IS NULL OR id=${operationId ?? null}::uuid)
          AND (lease_expires_at IS NULL OR lease_expires_at<=${now})
          AND (dispatch_status='PENDING' OR (dispatch_status='CLAIMED' AND dispatch_lease_until<=${now})
            OR (dispatch_status='PUBLISHED' AND (published_at<=${new Date(now.getTime() - 300000)}
              OR (status='RUNNING' AND lease_expires_at<=${now}))))
          ORDER BY next_dispatch_at,id LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
        const claims: { operationId: string; token: string }[] = [];
        for (const row of rows) {
          const operation = await tx.aiEnrichmentOperation.findUniqueOrThrow({
            where: { id: row.id },
          });
          if (operation.dispatchCount >= 20) {
            await tx.aiEnrichmentOperation.update({
              where: { id: row.id },
              data: {
                status: "FAILED",
                lastErrorCode: "DISPATCH_EXHAUSTED",
                completedAt: now,
                failureRetryable: false,
                leaseExpiresAt: null,
              },
            });
            continue;
          }
          const token = randomUUID();
          await tx.aiEnrichmentOperation.update({
            where: { id: row.id },
            data: {
              dispatchStatus: "CLAIMED",
              dispatchToken: token,
              dispatchLeaseUntil: new Date(now.getTime() + durationMs),
              dispatchCount: { increment: 1 },
            },
          });
          claims.push({ operationId: row.id, token });
        }
        return claims;
      });
    },
    async settleDispatch(
      claim: { operationId: string; token: string },
      published: boolean,
      retryDelayMs = 1000,
    ) {
      uuid(claim.operationId);
      uuid(claim.token);
      if (
        typeof published !== "boolean" ||
        !Number.isInteger(retryDelayMs) ||
        retryDelayMs < 1000 ||
        retryDelayMs > 3600000
      )
        throw new EnrichmentError("INVALID_INPUT");
      return db.$transaction(async (tx) => {
        const now = await databaseNow(tx);
        const changed = await tx.aiEnrichmentOperation.updateMany({
          where: {
            id: claim.operationId,
            status: { in: ["PENDING", "RUNNING"] },
            dispatchStatus: "CLAIMED",
            dispatchToken: claim.token,
            dispatchLeaseUntil: { gt: now },
          },
          data: {
            dispatchStatus: published ? "PUBLISHED" : "PENDING",
            dispatchLeaseUntil: null,
            publishedAt: published ? now : null,
            ...(!published
              ? { nextDispatchAt: new Date(now.getTime() + retryDelayMs) }
              : {}),
          },
        });
        if (changed.count !== 1) throw new EnrichmentError("CONFLICT");
      });
    },
  };
}

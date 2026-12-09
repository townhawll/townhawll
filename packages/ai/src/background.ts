import { createLogger } from "@townhawll/observability/logger";
import {
  createGroqClient,
  type GroqCooldownStore,
} from "@townhawll/integrations/groq";
import { GroqError } from "@townhawll/integrations/groq-contracts";
import {
  loadGroqEnvironment,
  groqSettingsSchema,
  groqRoutingPolicySchema,
  groqConfigurationSchema,
  type GroqConfiguration,
} from "@townhawll/config/groq-env";
import { editorialDocumentSchema } from "@townhawll/content/editorial-contracts";
import { createEnrichmentExecution } from "./execution.ts";
import {
  EnrichmentError,
  enrichmentMessageSchema,
  type EnrichmentMessage,
} from "./contracts.ts";
import {
  operationRoutingPolicy,
  operationRevisionCurrent,
  type Database,
} from "./repository.ts";
import { contractSchemaFingerprint, fingerprint } from "./fingerprints.ts";
import {
  resolveEnrichmentTask,
  type EnrichmentTaskDefinition,
} from "./tasks.ts";
import { QueuePublishError } from "@townhawll/integrations/cloudflare-queue";

export type EnrichmentPublisher = (message: EnrichmentMessage) => Promise<void>;
export async function dispatchEnrichments(
  db: Database,
  publish: EnrichmentPublisher,
  options: { operationId?: string; limit?: number } = {},
) {
  const logger = createLogger("ai.dispatch");
  const execution = createEnrichmentExecution(db, { serviceId: "ai-dispatch" });
  const claims = await execution.claimDispatch(
    options.limit ?? 10,
    30000,
    options.operationId,
  );
  let published = 0;
  for (const claim of claims) {
    try {
      await publish(
        enrichmentMessageSchema.parse({
          version: 1,
          operationId: claim.operationId,
        }),
      );
      await execution.settleDispatch(claim, true);
      published++;
      logger.info(
        { event: "ai.dispatch.succeeded", operationId: claim.operationId },
        "AI operation dispatched.",
      );
    } catch (error) {
      // An uncertain HTTP outcome may already have enqueued the ID. Claims fence
      // duplicate delivery; the outbox remains the authority for later recovery.
      const delay =
        error instanceof QueuePublishError
          ? Math.max(1000, Math.min(error.retryAfterMs ?? 60000, 3600000))
          : 60000;
      try {
        await execution.settleDispatch(claim, false, delay);
      } catch {
        /* Expired claims are recovered by the next scheduled sweep. */
      }
      logger.warn(
        { event: "ai.dispatch.failed", operationId: claim.operationId },
        "AI operation dispatch remains pending.",
      );
    }
  }
  return { claimed: claims.length, published };
}

export function createEnrichmentProcessor(dependencies: {
  database: Database;
  cooldowns: GroqCooldownStore;
  configuration?: () => GroqConfiguration;
  resolveTask?: typeof resolveEnrichmentTask;
  fetch?: typeof fetch;
  timeoutMs?: number;
}) {
  const db = dependencies.database;
  const logger = createLogger("ai.execution");
  return async (
    operationId: string,
  ): Promise<"completed" | "skipped" | "deferred" | "failed"> => {
    const execution = createEnrichmentExecution(
      db,
      { serviceId: "ai-enrichment" },
      {
        credentials: () =>
          (dependencies.configuration ?? loadGroqEnvironment)().credentials,
      },
    );
    const lease = await execution.claim(operationId, 120000);
    if (!lease) {
      logger.info(
        { event: "ai.execution.skipped", operationId },
        "AI operation is terminal, leased, stale or not due.",
      );
      return "skipped";
    }
    logger.info(
      { event: "ai.execution.claimed", operationId, leaseEpoch: lease.epoch },
      "AI operation claimed.",
    );
    const operation = await db.aiEnrichmentOperation.findUniqueOrThrow({
      where: { id: operationId },
      include: { draft: true },
    });
    let task: EnrichmentTaskDefinition | null;
    let configuration: GroqConfiguration;
    try {
      configuration = groqConfigurationSchema.parse(
        (dependencies.configuration ?? loadGroqEnvironment)(),
      );
      task = (dependencies.resolveTask ?? resolveEnrichmentTask)(operation);
      if (
        !task ||
        contractSchemaFingerprint(task) !== operation.outputSchemaFingerprint
      )
        throw new Error();
    } catch {
      await execution.fail(lease, { code: "CONFIGURATION", retryable: false });
      logger.error(
        { event: "ai.execution.failed", operationId, code: "CONFIGURATION" },
        "AI operation contract or configuration is unavailable.",
      );
      return "failed";
    }
    const document = editorialDocumentSchema.safeParse(operation.draft.data);
    if (
      !document.success ||
      (fingerprint({
        data: operation.draft.data,
        draftRevision: operation.draft.revision,
      }) !== operation.inputFingerprint &&
        (operation.draftRevision === operation.draft.revision ||
          !operationRevisionCurrent(
            operation,
            operation.draft.revision,
            operation.draft.data,
          )))
    ) {
      await execution.fail(lease, { code: "STALE_INPUT", retryable: false });
      return "failed";
    }
    const config = groqSettingsSchema
      .extend({ routing: groqRoutingPolicySchema.optional() })
      .safeParse(operation.configuration);
    if (!config.success) {
      await execution.fail(lease, { code: "CONFIGURATION", retryable: false });
      return "failed";
    }
    const { routing: _routing, ...settings } = config.data;
    const client = createGroqClient(configuration, {
      cooldowns: dependencies.cooldowns,
      ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    });
    try {
      const result = await client.generateStructured({
        messages: task.messages(document.data, operation),
        schema: task.schema,
        schemaName: "EnrichmentResult",
        requestId: operation.requestId,
        settings,
        routing: operationRoutingPolicy(operation),
        timeoutMs: dependencies.timeoutMs ?? 45000,
        maxAttempts: Math.min(3, 5 - operation.attemptCount),
        beforeAttempt: async (attempt) => {
          await execution.beginAttempt(lease, attempt);
        },
        onAttempt: async (receipt) => {
          await execution.recordReceipt(lease, receipt);
        },
      });
      const validated = task.validateResult
        ? task.validateResult(result.data, document.data, operation)
        : result.data;
      const proposal = await execution.complete(lease, validated, task);
      if (!proposal) return "skipped";
      logger.info(
        {
          event: "ai.execution.completed",
          operationId,
          requestId: operation.requestId,
        },
        "AI proposal committed.",
      );
      return "completed";
    } catch (error) {
      if (
        error instanceof EnrichmentError &&
        ["LEASE_LOST", "CONFLICT"].includes(error.code)
      )
        return "skipped";
      if (!(error instanceof GroqError)) throw error; // Database failures: queue redelivery/recovery, never another unrecorded POST.
      const receipt = error.receipt;
      const uncertain =
        receipt?.outcomeUncertain || error.code === "RECEIPT_UNAVAILABLE";
      const auth =
        receipt?.errorCode &&
        ["AUTHENTICATION", "FORBIDDEN"].includes(receipt.errorCode);
      const code =
        error.code === "ATTEMPT_LIMIT" && receipt?.retryable
          ? (receipt.errorCode ?? error.code)
          : error.code;
      const canRetry =
        !uncertain &&
        !auth &&
        error.retryable &&
        [
          "RATE_LIMIT",
          "NO_ELIGIBLE_CREDENTIAL",
          "ROUTING_UNAVAILABLE",
          "UNAVAILABLE",
        ].includes(code);
      const failure = {
        code: uncertain
          ? "UNCERTAIN_EXECUTION"
          : auth
            ? receipt.errorCode!
            : code,
        retryable: canRetry,
        retryAfterMs: error.retryAfterMs,
      };
      try {
        if (canRetry) {
          const status = await execution.defer(
            lease,
            failure,
            Math.max(1000, Math.min(error.retryAfterMs ?? 60000, 86400000)),
          );
          if (status !== "RUNNING") {
            logger.warn(
              { event: "ai.execution.stopped", operationId, status },
              "AI retry was exhausted or its draft is no longer current.",
            );
            return status === "FAILED" ? "failed" : "skipped";
          }
          logger.info(
            {
              event: "ai.execution.deferred",
              operationId,
              code: failure.code,
              retryAfterMs: failure.retryAfterMs,
            },
            "AI operation scheduled for later execution.",
          );
          return "deferred";
        }
        await execution.fail(lease, failure);
      } catch (stateError) {
        if (
          stateError instanceof EnrichmentError &&
          stateError.code === "LEASE_LOST"
        )
          return "skipped";
        throw stateError;
      }
      logger.warn(
        { event: "ai.execution.failed", operationId, code: failure.code },
        "AI operation failed.",
      );
      return "failed";
    }
  };
}

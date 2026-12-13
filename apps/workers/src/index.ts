import { createWorkerDatabase } from "@townhawll/db/worker";
import { createWorkerCache, RedisRuntimeError } from "@townhawll/cache/worker";
import {
  createEnrichmentProcessor,
  dispatchEnrichments,
} from "@townhawll/ai/background";
import { enrichmentMessageSchema } from "@townhawll/ai";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { aiWorkerSettingsSchema } from "@townhawll/config/queue-env";
import { createLogger } from "@townhawll/observability/logger";
import { serializeSafeError } from "@townhawll/observability/redact";
import {
  consumeCatalogueMedia,
  isCatalogueMediaQueue,
  maintainCatalogueMedia,
  publishDueCatalogueMedia,
  type MediaWorkerEnv,
} from "./catalogue-media.ts";
import { runNotificationMaintenance } from "./notification-jobs.ts";
import {
  aiRecoveryCron,
  mediaCleanupCron,
  mediaDispatchCron,
  mediaReconciliationCron,
  notificationMaintenanceCron,
} from "./schedules.ts";

export interface Env extends MediaWorkerEnv {
  HYPERDRIVE: Hyperdrive;
  AI_ENRICHMENT_QUEUE: Queue<{ version: 1; operationId: string }>;
  REDIS_URL: string;
  GROQ_CREDENTIALS_JSON: string;
  GROQ_MODEL?: string;
  GROQ_MODEL_PRICING_JSON?: string;
  AI_EXECUTION_TIMEOUT_MS?: string;
  AI_RECOVERY_BATCH_SIZE?: string;
}

export function createWorker(dependencies: { fetch?: typeof fetch } = {}) {
  return {
    fetch(request: Request): Response {
      return new URL(request.url).pathname === "/health" &&
        request.method === "GET"
        ? Response.json(
            { status: "ok", service: "townhawll-ai" },
            { headers: { "Cache-Control": "no-store" } },
          )
        : new Response(null, { status: 404 });
    },
    async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
      if (isCatalogueMediaQueue(batch.queue))
        return consumeCatalogueMedia(batch, env, dependencies.fetch ?? fetch);
      const logger = createLogger("workers.ai");
      for (const message of batch.messages) {
        const parsed = enrichmentMessageSchema.safeParse(message.body);
        if (!parsed.success) {
          logger.warn(
            {
              event: "ai.queue.rejected",
              messageId: message.id,
              delivery: message.attempts,
            },
            "Unsupported AI queue message; bounded retries lead to the dead-letter queue.",
          );
          message.retry({ delaySeconds: 30 });
          continue;
        }
        const operationId = parsed.data.operationId;
        let db: ReturnType<typeof createWorkerDatabase> | undefined;
        let cache: ReturnType<typeof createWorkerCache> | undefined;
        try {
          const settings = aiWorkerSettingsSchema.parse({
            executionTimeoutMs: env.AI_EXECUTION_TIMEOUT_MS,
            recoveryBatchSize: env.AI_RECOVERY_BATCH_SIZE,
          });
          db = createWorkerDatabase(env.HYPERDRIVE);
          cache = createWorkerCache(env.REDIS_URL);
          logger.info(
            {
              event: "ai.queue.received",
              operationId,
              messageId: message.id,
              delivery: message.attempts,
            },
            "AI queue message received.",
          );
          const process = createEnrichmentProcessor({
            database: db,
            cooldowns: cache.cooldowns,
            timeoutMs: settings.executionTimeoutMs,
            configuration: () =>
              loadGroqEnvironment({
                GROQ_CREDENTIALS_JSON: env.GROQ_CREDENTIALS_JSON,
                GROQ_MODEL: env.GROQ_MODEL,
                GROQ_MODEL_PRICING_JSON: env.GROQ_MODEL_PRICING_JSON,
              }),
            ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
          });
          await process(operationId);
          message.ack();
        } catch (error) {
          logger.error(
            {
              event: "ai.queue.retry",
              operationId,
              messageId: message.id,
              delivery: message.attempts,
              errorType: serializeSafeError(error).type,
              ...(error instanceof RedisRuntimeError
                ? { diagnostic: error.diagnostic }
                : {}),
            },
            "AI queue delivery failed.",
          );
          message.retry({
            delaySeconds: Math.min(
              300,
              30 * 2 ** Math.min(message.attempts - 1, 4),
            ),
          });
        } finally {
          // Cleanup must not undo acknowledgement or hide the original failure.
          await Promise.allSettled([cache?.close(), db?.$disconnect()]);
        }
      }
    },
    async scheduled(event: ScheduledController, env: Env): Promise<void> {
      if (event.cron === notificationMaintenanceCron) {
        const db = createWorkerDatabase(env.HYPERDRIVE);
        try {
          await runNotificationMaintenance(db, new Date(event.scheduledTime));
        } finally {
          await db.$disconnect();
        }
        return;
      }
      if (
        event.cron === mediaCleanupCron ||
        event.cron === mediaReconciliationCron
      ) {
        await maintainCatalogueMedia(
          env,
          event.cron === mediaCleanupCron ? "cleanup" : "reconcile-interrupted",
          event.scheduledTime,
          dependencies.fetch ?? fetch,
        );
        return;
      }
      if (event.cron !== aiRecoveryCron && event.cron !== mediaDispatchCron)
        return;
      const db = createWorkerDatabase(env.HYPERDRIVE);
      try {
        if (event.cron === mediaDispatchCron) {
          await publishDueCatalogueMedia(db, env);
          return;
        }
        const settings = aiWorkerSettingsSchema.parse({
          executionTimeoutMs: env.AI_EXECUTION_TIMEOUT_MS,
          recoveryBatchSize: env.AI_RECOVERY_BATCH_SIZE,
        });
        const result = await dispatchEnrichments(
          db,
          async (message) => {
            await env.AI_ENRICHMENT_QUEUE.send(message);
          },
          { limit: settings.recoveryBatchSize },
        );
        const logger = createLogger("workers.ai");
        const log = result.claimed
          ? logger.info.bind(logger)
          : logger.debug.bind(logger);
        log(
          { event: "ai.recovery.executed", ...result },
          "AI dispatch recovery completed.",
        );
      } finally {
        await db.$disconnect();
      }
    },
  } satisfies ExportedHandler<Env>;
}
export default createWorker();

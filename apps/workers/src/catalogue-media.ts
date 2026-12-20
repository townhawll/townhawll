import {
  dispatchCoverMedia,
  failCoverDelivery,
  terminalCoverStates,
} from "@townhawll/db/cover-media";
import {
  catalogueMediaMessageSchema,
  mediaProcessorWorkerSchema,
  mediaSwitchEnabled,
  type CatalogueMediaMessage,
} from "@townhawll/config/queue-env";
import { dispatchCatalogueMedia } from "@townhawll/content/catalogue-media";
import { createWorkerDatabase } from "@townhawll/db/worker";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import { createLogger } from "@townhawll/observability/logger";
import { z } from "zod";

export interface MediaWorkerEnv {
  HYPERDRIVE: Hyperdrive;
  CATALOGUE_MEDIA_QUEUE: Queue<CatalogueMediaMessage>;
  MEDIA_PROCESSING_ENABLED?: string;
  MEDIA_MAINTENANCE_ENABLED?: string;
  MEDIA_PROCESSOR_ORIGIN?: string;
  MEDIA_PROCESSOR_INVOCATION_SECRET?: string;
  NODE_ENV?: string;
}

const processorReply = z.object({
  ok: z.boolean(),
  outcome: z.string().max(80),
  retryable: z.boolean(),
  operationId: z.uuid().optional(),
  stage: z
    .string()
    .regex(/^[a-z-]{1,40}$/)
    .optional(),
  code: z
    .string()
    .regex(/^[A-Z0-9_]{1,80}$/)
    .optional(),
});
type MediaDb = Pick<
  ReturnType<typeof createWorkerDatabase>,
  "mediaAssetVersion"
>;
const maxRetries = 5; // Matches the catalogue queue consumers in wrangler.jsonc.

async function invokeProcessor(
  env: MediaWorkerEnv,
  path: "process" | "cleanup" | "reconcile-interrupted",
  body: object,
  requestId: string,
  invoke: typeof fetch,
) {
  const configuration = mediaProcessorWorkerSchema.safeParse({
    origin: env.MEDIA_PROCESSOR_ORIGIN,
    secret: env.MEDIA_PROCESSOR_INVOCATION_SECRET,
  });
  if (
    !configuration.success ||
    (env.NODE_ENV === "production" &&
      !configuration.data.origin.startsWith("https://"))
  )
    return { error: "PROCESSOR_CONFIGURATION_INVALID" } as const;
  try {
    const response = await invoke(
      new URL(`/internal/media/${path}`, configuration.data.origin),
      {
        method: "POST",
        redirect: "manual",
        headers: {
          authorization: `Bearer ${configuration.data.secret}`,
          "content-type": "application/json",
          "x-request-id": requestId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(135_000),
      },
    );
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return { error: "PROCESSOR_REDIRECT_REJECTED" } as const;
    }
    return {
      response,
      result: processorReply.safeParse(await response.json()).data,
    };
  } catch {
    return { error: "PROCESSOR_UNREACHABLE" } as const;
  }
}

export async function maintainCatalogueMedia(
  env: MediaWorkerEnv,
  task: "cleanup" | "reconcile-interrupted",
  scheduledTime: number,
  invoke: typeof fetch,
) {
  if (!mediaSwitchEnabled(env.MEDIA_MAINTENANCE_ENABLED)) return;
  const logger = createLogger("workers.catalogue_media");
  const body =
    task === "cleanup"
      ? { limit: 20 }
      : { recoverProcessing: mediaSwitchEnabled(env.MEDIA_PROCESSING_ENABLED) };
  const receipt = await invokeProcessor(
    env,
    task,
    body,
    `media-${task}-${scheduledTime}`,
    invoke,
  );
  const code =
    "error" in receipt
      ? receipt.error
      : (receipt.result?.code ??
        receipt.result?.outcome ??
        "PROCESSOR_PROTOCOL_ERROR");
  const context = {
    event: "catalogue_media.maintenance",
    task,
    scheduledTime,
    code,
  };
  if (
    !("error" in receipt) &&
    (receipt.result?.code === "MAINTENANCE_PAUSED" ||
      (receipt.response.ok && receipt.result?.ok))
  ) {
    logger.info(context, "Catalogue media maintenance finished");
    return;
  }
  logger.warn(context, "Catalogue media maintenance did not complete");
  throw new Error("Catalogue media maintenance did not complete.");
}

/** PostgreSQL is authoritative even if the producer or a queue delivery is repeated. */
export async function deliverCatalogueMedia(
  db: MediaDb,
  env: MediaWorkerEnv,
  operationId: string,
  attempt: number,
  invoke: typeof fetch,
) {
  const pending = {
    id: operationId,
    selectionRevision: { not: null },
    activatedAt: null,
  };
  async function defer() {
    await db.mediaAssetVersion.updateMany({
      where: pending,
      data: { dispatchAfter: new Date(Date.now() + 120_000) },
    });
    return { retry: false, code: "PROCESSING_PAUSED" };
  }
  async function failed(code: string, retry: boolean, stage = "dispatch") {
    if (!retry || attempt > maxRetries) {
      // Do not overwrite a live claim or a more specific, persisted processing error.
      await db.mediaAssetVersion.updateMany({
        where: {
          ...pending,
          status: { in: ["PENDING", "READY", "FAILED"] },
          failureStage: null,
        },
        data: {
          dispatchAfter: null,
          failureStage: stage,
          failureMessage: retry ? "DELIVERY_RETRIES_EXHAUSTED" : code,
          failureRetryable: retry,
        },
      });
    }
    return { retry, code };
  }

  const version = await db.mediaAssetVersion.findFirst({
    where: pending,
    select: { status: true, failureRetryable: true },
  });
  if (
    !version ||
    ["DELETING", "DELETED"].includes(version.status) ||
    (version.status === "FAILED" && version.failureRetryable !== true)
  )
    return { retry: false, code: "NO_PENDING_SELECTION" };
  if (!mediaSwitchEnabled(env.MEDIA_PROCESSING_ENABLED)) return defer();

  const receipt = await invokeProcessor(
    env,
    "process",
    { operationId },
    `media-${operationId}`,
    invoke,
  );
  if ("error" in receipt) return failed(receipt.error, true);
  const { response, result } = receipt;
  if (result?.code === "PROCESSING_PAUSED" && response.status === 503)
    return defer();
  if (!result || response.status === 401 || result.operationId !== operationId)
    return failed(result?.code ?? "PROCESSOR_PROTOCOL_ERROR", true);
  if (
    response.ok &&
    result.ok &&
    ["ACTIVATED", "ALREADY_ACTIVE"].includes(result.outcome)
  )
    return { retry: false, code: result.outcome };
  if (response.ok && result.ok) {
    const stillSelected = await db.mediaAssetVersion.count({ where: pending });
    return stillSelected
      ? failed("ACTIVATION_RECEIPT_MISSING", true)
      : { retry: false, code: "NO_PENDING_SELECTION" };
  }
  return failed(
    result.code ?? "PROCESSOR_FAILED",
    result.retryable,
    result.stage,
  );
}

async function deliverCoverMedia(
  db: Pick<ReturnType<typeof createWorkerDatabase>, "coverMediaJob">,
  env: MediaWorkerEnv,
  operationId: string,
  attempt: number,
  invoke: typeof fetch,
) {
  if (!mediaSwitchEnabled(env.MEDIA_PROCESSING_ENABLED))
    return { retry: false, code: "PROCESSING_PAUSED" };
  const job = await db.coverMediaJob.findUnique({
    where: { id: operationId },
    select: { selected: true, state: true, cleanupAfter: true },
  });
  const cleanupDue =
    job?.cleanupAfter &&
    job.cleanupAfter <= new Date() &&
    terminalCoverStates.some((state) => state === job.state);
  if (
    !cleanupDue &&
    (!job?.selected || (job.state !== "QUEUED" && job.state !== "PROCESSING"))
  )
    return { retry: false, code: "NO_PENDING_SELECTION" };
  const receipt = await invokeProcessor(
    env,
    "process",
    { kind: "COVER", operationId },
    `cover-${operationId}`,
    invoke,
  );
  const result = "error" in receipt ? undefined : receipt.result;
  if (result?.code === "PROCESSING_PAUSED")
    return { retry: false, code: "PROCESSING_PAUSED" };
  if (result?.ok && result.operationId === operationId)
    return { retry: false, code: result.outcome };
  const code =
    "error" in receipt
      ? receipt.error
      : (result?.code ?? "PROCESSOR_PROTOCOL_ERROR");
  const retry = result?.operationId === operationId ? result.retryable : true;
  if (!retry || attempt > maxRetries)
    await failCoverDelivery(
      db,
      operationId,
      retry ? "DELIVERY_RETRIES_EXHAUSTED" : code,
    );
  return { retry, code };
}

export function isCatalogueMediaQueue(queue: string) {
  return [
    "townhawll-media-development",
    "townhawll-media-staging",
    "townhawll-media",
  ].includes(queue);
}

export async function consumeCatalogueMedia(
  batch: MessageBatch<unknown>,
  env: MediaWorkerEnv,
  invoke = fetch,
) {
  const logger = createLogger("workers.catalogue_media");
  const db = createWorkerDatabase(env.HYPERDRIVE);
  try {
    for (const message of batch.messages) {
      const parsed = catalogueMediaMessageSchema.safeParse(message.body);
      if (!parsed.success) {
        logger.warn(
          { event: "catalogue_media.invalid_message", messageId: message.id },
          "Invalid catalogue media queue message",
        );
        message.retry({ delaySeconds: 30 });
        continue;
      }
      const { operationId } = parsed.data;
      let result: Awaited<ReturnType<typeof deliverCatalogueMedia>>;
      try {
        const deliver =
          parsed.data.kind === "COVER"
            ? deliverCoverMedia
            : deliverCatalogueMedia;
        result = await deliver(db, env, operationId, message.attempts, invoke);
      } catch {
        result = { retry: true, code: "DATABASE_UNAVAILABLE" };
      }
      const context = {
        event: "catalogue_media.delivery",
        operationId,
        code: result.code,
        retry: result.retry,
        attempt: message.attempts,
      };
      if (result.retry) {
        logger.warn(context, "Catalogue media delivery needs retry");
        message.retry({
          delaySeconds: Math.min(
            300,
            20 * 2 ** Math.max(0, message.attempts - 1),
          ),
        });
      } else {
        logger.info(context, "Catalogue media delivery settled");
        message.ack();
      }
    }
  } finally {
    await Promise.allSettled([db.$disconnect()]);
  }
}

export async function publishDueCatalogueMedia(
  db: MediaDb &
    Pick<
      ReturnType<typeof createWorkerDatabase>,
      "catalogueMediaControl" | "coverMediaJob"
    >,
  env: MediaWorkerEnv,
) {
  if (
    !env.CATALOGUE_MEDIA_QUEUE ||
    !(await catalogueMediaEnabled(db, "PROCESSING", {
      MEDIA_PROCESSING_ENABLED: env.MEDIA_PROCESSING_ENABLED,
    }))
  )
    return;
  const result = await dispatchCatalogueMedia(db, async (messages) => {
    for (const message of messages)
      await env.CATALOGUE_MEDIA_QUEUE.send(message);
  });
  await dispatchCoverMedia(db, async (operationId) => {
    await env.CATALOGUE_MEDIA_QUEUE.send({
      version: 1,
      kind: "COVER",
      operationId,
    });
  });
  if (result.published || result.deferred)
    createLogger("workers.catalogue_media").info(
      { event: "catalogue_media.dispatch", ...result },
      "Catalogue media outbox sweep",
    );
}

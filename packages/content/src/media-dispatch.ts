import {
  loadMediaQueueProducerEnvironment,
  type CatalogueMediaMessage,
} from "@townhawll/config/queue-env";
import { dispatchCoverMedia } from "@townhawll/db/cover-media";
import { catalogueMediaEnabled } from "@townhawll/db/media-controls";
import type { PrismaClient } from "@townhawll/db/runtime-client";
import {
  createCloudflareMediaQueuePublisher,
  QueuePublishError,
} from "@townhawll/integrations/cloudflare-queue";
import { createLogger } from "@townhawll/observability/logger";
import { dispatchCatalogueMedia } from "./catalogue-media.ts";

export type MediaDispatchScheduler = (work: () => Promise<void>) => void;

/** Register only after the transaction has committed. Recovery remains authoritative. */
export function scheduleMediaDispatch(
  database: PrismaClient | undefined,
  operationIds: string[],
  schedule?: MediaDispatchScheduler,
  kind: "CATALOGUE" | "COVER" = "CATALOGUE",
) {
  if (!schedule || !operationIds.length) return;
  const ids = [...new Set(operationIds)];
  const logger = createLogger("content.media_dispatch");
  const started = performance.now();
  const context = { operationIds: ids, kind };
  const deferred = (category: string) =>
    logger.warn({
      event: "catalogue_media.immediate_deferred",
      ...context,
      category,
      published: 0,
      deferred: ids.length,
      durationMs: Math.round(performance.now() - started),
    });
  try {
    schedule(async () => {
      let publisher: ReturnType<typeof createCloudflareMediaQueuePublisher>;
      try {
        publisher = createCloudflareMediaQueuePublisher(
          loadMediaQueueProducerEnvironment(),
        );
      } catch {
        deferred("QUEUE_CONFIGURATION");
        return;
      }
      try {
        const db = database ?? (await import("@townhawll/db")).db;
        if (!(await catalogueMediaEnabled(db, "PROCESSING"))) {
          deferred("PROCESSING_PAUSED");
          return;
        }
        const publish = async (messages: CatalogueMediaMessage[]) => {
          const publicationStarted = performance.now();
          try {
            await publisher(messages);
          } catch (error) {
            logger.warn({
              event: "catalogue_media.immediate_publish_failed",
              kind,
              operationIds: messages.map(({ operationId }) => operationId),
              category:
                error instanceof QueuePublishError && error.status !== null
                  ? "QUEUE_HTTP"
                  : "QUEUE_PUBLICATION_UNCONFIRMED",
              status: error instanceof QueuePublishError ? error.status : null,
              durationMs: Math.round(performance.now() - publicationStarted),
            });
            throw error;
          }
        };
        const result =
          kind === "COVER"
            ? await dispatchCoverMedia(
                db,
                (operationId) =>
                  publish([{ version: 1, kind: "COVER", operationId }]),
                ids,
              )
            : await dispatchCatalogueMedia(db, publish, ids);
        logger.info({
          event: "catalogue_media.immediate_dispatch",
          ...context,
          ...result,
          durationMs: Math.round(performance.now() - started),
        });
      } catch {
        logger.warn({
          event: "catalogue_media.immediate_dispatch_failed",
          ...context,
          category: "OUTBOX_UNAVAILABLE",
          durationMs: Math.round(performance.now() - started),
        });
      }
    });
  } catch {
    deferred("SCHEDULING_UNAVAILABLE");
  }
}

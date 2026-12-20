import { z } from "zod";
import {
  catalogueMediaMessageSchema,
  queueProducerConfigurationSchema,
  type CatalogueMediaMessage,
} from "@townhawll/config/queue-env";
import { createProviderHttpClient } from "./http/client.ts";
import { ProviderHttpError } from "./http/errors.ts";

export class QueuePublishError extends Error {
  override name = "QueuePublishError";
  constructor(
    readonly retryable: boolean,
    readonly status: number | null = null,
    readonly retryAfterMs: number | null = null,
  ) {
    super("Queue publishing failed.");
  }
}
/** Cloudflare's supported external-server producer API. Uncertain publication is retried by the durable outbox. */
function createQueueRequest(
  configuration: z.infer<typeof queueProducerConfigurationSchema>,
  dependencies: { fetch?: typeof fetch } = {},
) {
  const parsed = queueProducerConfigurationSchema.safeParse(configuration);
  if (!parsed.success) throw new QueuePublishError(false);
  const config = parsed.data;
  const client = createProviderHttpClient(
    {
      provider: "CLOUDFLARE_QUEUES",
      baseUrl: "https://api.cloudflare.com/",
      timeoutMs: 5000,
      totalTimeoutMs: 5000,
      maxAttempts: 1,
      maxResponseBytes: 16384,
      concurrency: 1,
      requestsPerSecond: 10,
    },
    dependencies,
  );
  return async (body: unknown, batch = false) => {
    try {
      const response = await client.requestJson({
        path: `/client/v4/accounts/${config.accountId}/queues/${config.queueId}/messages${batch ? "/batch" : ""}`,
        method: "POST",
        retryable: false,
        headers: {
          Authorization: `Bearer ${config.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      if (
        !z
          .object({
            success: z.literal(true),
            errors: z.array(z.unknown()).max(0).optional(),
          })
          .safeParse(response).success
      )
        throw new QueuePublishError(true);
    } catch (error) {
      if (error instanceof QueuePublishError) throw error;
      if (error instanceof ProviderHttpError)
        throw new QueuePublishError(
          ![400, 401, 403, 404, 422].includes(error.status ?? 0),
          error.status,
          error.retryAfterMs,
        );
      throw new QueuePublishError(true);
    }
  };
}

export function createCloudflareQueuePublisher(
  configuration: z.infer<typeof queueProducerConfigurationSchema>,
  dependencies: { fetch?: typeof fetch } = {},
) {
  const send = createQueueRequest(configuration, dependencies);
  return async (message: { version: 1; operationId: string }) => {
    if (
      !z
        .strictObject({ version: z.literal(1), operationId: z.uuid() })
        .safeParse(message).success
    )
      throw new QueuePublishError(false);
    await send({ body: message, content_type: "json" });
  };
}

export function createCloudflareMediaQueuePublisher(
  configuration: z.infer<typeof queueProducerConfigurationSchema>,
  dependencies: { fetch?: typeof fetch } = {},
) {
  const send = createQueueRequest(configuration, dependencies);
  return async (messages: CatalogueMediaMessage[]) => {
    if (
      !z.array(catalogueMediaMessageSchema).min(1).max(20).safeParse(messages)
        .success
    )
      throw new QueuePublishError(false);
    await send(
      { messages: messages.map((body) => ({ body, content_type: "json" })) },
      true,
    );
  };
}

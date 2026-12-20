import { z } from "zod";

export const queueProducerConfigurationSchema = z.strictObject({
  accountId: z.string().regex(/^[a-f0-9]{32}$/),
  queueId: z.string().regex(/^[a-f0-9]{32}$/),
  apiToken: z.string().min(20).max(512),
});
export function loadQueueProducerEnvironment(
  environment: Record<string, string | undefined> = process.env,
) {
  const parsed = queueProducerConfigurationSchema.safeParse({
    accountId: environment.CLOUDFLARE_ACCOUNT_ID,
    queueId: environment.AI_ENRICHMENT_QUEUE_ID,
    apiToken: environment.CLOUDFLARE_QUEUES_API_TOKEN,
  });
  if (!parsed.success)
    throw new Error("Invalid AI queue producer configuration.");
  return parsed.data;
}
export function loadMediaQueueProducerEnvironment(
  environment: Record<string, string | undefined> = process.env,
) {
  const parsed = queueProducerConfigurationSchema.safeParse({
    accountId: environment.CLOUDFLARE_ACCOUNT_ID,
    queueId: environment.CATALOGUE_MEDIA_QUEUE_ID,
    apiToken: environment.CLOUDFLARE_QUEUES_API_TOKEN,
  });
  if (
    !parsed.success ||
    parsed.data.queueId === environment.AI_ENRICHMENT_QUEUE_ID
  )
    throw new Error("Invalid media queue producer configuration.");
  return parsed.data;
}

export const aiWorkerSettingsSchema = z.strictObject({
  executionTimeoutMs: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60000)
    .default(45000),
  recoveryBatchSize: z.coerce.number().int().min(1).max(25).default(10),
});

export const catalogueMediaMessageSchema = z.strictObject({
  version: z.literal(1),
  operationId: z.uuid({ version: "v4" }),
  kind: z.literal("COVER").optional(),
});
export type CatalogueMediaMessage = z.infer<typeof catalogueMediaMessageSchema>;

export function mediaSwitchEnabled(value: string | undefined) {
  return value === undefined || value === "true";
}

export const mediaProcessorWorkerSchema = z.strictObject({
  origin: z.string().refine((value) => {
    const url = URL.parse(value);
    return (
      url !== null &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  }),
  secret: z.string().regex(/^[a-zA-Z0-9_-]{32,256}$/),
});

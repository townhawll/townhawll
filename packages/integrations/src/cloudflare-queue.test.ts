import { describe, expect, it, vi } from "vitest";
import {
  createCloudflareQueuePublisher,
  createCloudflareMediaQueuePublisher,
  QueuePublishError,
} from "./cloudflare-queue.ts";
import {
  loadMediaQueueProducerEnvironment,
  loadQueueProducerEnvironment,
} from "@townhawll/config/queue-env";

const config = {
  accountId: "a".repeat(32),
  queueId: "b".repeat(32),
  apiToken: "private-queue-credential",
};
const message = {
  version: 1 as const,
  operationId: "01234567-1234-4123-8123-0123456789ab",
};
describe("Cloudflare external queue producer", () => {
  it("validates server configuration without exposing supplied values", () => {
    expect(
      loadQueueProducerEnvironment({
        CLOUDFLARE_ACCOUNT_ID: config.accountId,
        AI_ENRICHMENT_QUEUE_ID: config.queueId,
        CLOUDFLARE_QUEUES_API_TOKEN: config.apiToken,
      }),
    ).toEqual(config);
    expect(() =>
      loadQueueProducerEnvironment({
        CLOUDFLARE_QUEUES_API_TOKEN: config.apiToken,
      }),
    ).toThrow("Invalid AI queue producer configuration.");
  });
  it("publishes only a versioned operation identity using the supported HTTP API", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ success: true }));
    await createCloudflareQueuePublisher(config, { fetch })(message);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url instanceof URL ? url.href : url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/queues/${config.queueId}/messages`,
    );
    if (typeof init?.body !== "string")
      throw new Error("Expected JSON request body.");
    expect(JSON.parse(init.body)).toEqual({
      body: message,
      content_type: "json",
    });
    expect(new Headers(init?.headers).get("authorization")).toBe(
      `Bearer ${config.apiToken}`,
    );
  });
  it.each([401, 403, 429, 503])(
    "classifies HTTP %i and never blindly repeats a possibly accepted publish",
    async (status) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        new Response("private response", {
          status,
          headers: { "Retry-After": "5" },
        }),
      );
      const failure = await createCloudflareQueuePublisher(config, { fetch })(
        message,
      ).catch((error) => error as unknown);
      expect(failure).toBeInstanceOf(QueuePublishError);
      expect(failure).toMatchObject({ retryable: status >= 429, status });
      expect(String(failure)).not.toMatch(/private|credential/);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("rejects malformed acknowledgements and invalid operation IDs", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ success: false }));
    const publish = createCloudflareQueuePublisher(config, { fetch });
    await expect(publish(message)).rejects.toBeInstanceOf(QueuePublishError);
    await expect(
      publish({ ...message, operationId: "invalid" }),
    ).rejects.toBeInstanceOf(QueuePublishError);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("media queue producer", () => {
  it("requires a distinct media queue and never falls back to the AI queue", () => {
    const env = {
      CLOUDFLARE_ACCOUNT_ID: config.accountId,
      CLOUDFLARE_QUEUES_API_TOKEN: config.apiToken,
      AI_ENRICHMENT_QUEUE_ID: "c".repeat(32),
    };
    expect(() => loadMediaQueueProducerEnvironment(env)).toThrow(
      "Invalid media queue producer configuration.",
    );
    expect(() =>
      loadMediaQueueProducerEnvironment({
        ...env,
        CATALOGUE_MEDIA_QUEUE_ID: "bad",
      }),
    ).toThrow("Invalid media queue producer configuration.");
    expect(() =>
      loadMediaQueueProducerEnvironment({
        ...env,
        CATALOGUE_MEDIA_QUEUE_ID: env.AI_ENRICHMENT_QUEUE_ID,
      }),
    ).toThrow("Invalid media queue producer configuration.");
    expect(
      loadMediaQueueProducerEnvironment({
        ...env,
        CATALOGUE_MEDIA_QUEUE_ID: config.queueId,
      }),
    ).toEqual(config);
  });

  it("publishes catalogue and cover contracts as JSON in one bounded batch", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ success: true, errors: [] }));
    const messages = [message, { ...message, kind: "COVER" as const }];
    await createCloudflareMediaQueuePublisher(config, { fetch })(messages);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url instanceof URL ? url.href : url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/queues/${config.queueId}/messages/batch`,
    );
    if (typeof init?.body !== "string")
      throw new Error("Expected JSON request body.");
    expect(JSON.parse(init.body) as unknown).toEqual({
      messages: messages.map((body) => ({ body, content_type: "json" })),
    });
    await expect(
      createCloudflareMediaQueuePublisher(config, { fetch })(
        Array(21).fill(message) as typeof messages,
      ),
    ).rejects.toBeInstanceOf(QueuePublishError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    { success: false },
    { success: true, errors: [{ code: 7003 }] },
    {},
  ])("rejects ambiguous or failed acknowledgements", async (body) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(body));
    await expect(
      createCloudflareMediaQueuePublisher(config, { fetch })([message]),
    ).rejects.toBeInstanceOf(QueuePublishError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("defers on transport failure instead of blindly retrying", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new Error("connection lost"));
    await expect(
      createCloudflareMediaQueuePublisher(config, { fetch })([message]),
    ).rejects.toBeInstanceOf(QueuePublishError);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  createCloudflareQueuePublisher,
  QueuePublishError,
} from "./cloudflare-queue.ts";
import { loadQueueProducerEnvironment } from "@townhawll/config/queue-env";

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

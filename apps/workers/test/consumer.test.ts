import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorker, type Env } from "../src/index.ts";
import * as database from "@townhawll/db/worker";
import { enrichmentMessageSchema } from "@townhawll/ai";

afterEach(() => vi.restoreAllMocks());
function delivery(body: unknown) {
  const message = {
    id: "message-1",
    timestamp: new Date(),
    attempts: 1,
    body,
    ack: vi.fn(),
    retry: vi.fn(),
  } satisfies Message<unknown>;
  const batch = {
    queue: "ai-test",
    metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } },
    messages: [message],
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } satisfies MessageBatch<unknown>;
  return { message, batch };
}
describe("AI queue boundary", () => {
  it("serves health and has no administrative HTTP execution endpoints", () => {
    const worker = createWorker();
    expect(
      worker.fetch(new Request("https://example.test/health")).status,
    ).toBe(200);
    expect(
      worker.fetch(
        new Request("https://example.test/execute", { method: "POST" }),
      ).status,
    ).toBe(404);
  });
  it.each([
    null,
    {},
    { version: 2, operationId: crypto.randomUUID() },
    { version: 1, operationId: "invalid" },
    { version: 1, operationId: crypto.randomUUID(), apiKey: "not-allowed" },
  ])(
    "rejects invalid envelopes without touching databases or providers",
    async (body) => {
      const db = vi.spyOn(database, "createWorkerDatabase");
      const { message, batch } = delivery(body);
      expect(enrichmentMessageSchema.safeParse(body).success).toBe(false);
      await createWorker().queue(batch, {} as Env);
      expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
      expect(message.ack).not.toHaveBeenCalled();
      expect(db).not.toHaveBeenCalled();
    },
  );
  it("retries transient database failures without acknowledging or calling Groq", async () => {
    vi.spyOn(database, "createWorkerDatabase").mockImplementation(() => {
      throw new Error("private database detail");
    });
    const fetch = vi.fn<typeof globalThis.fetch>();
    const { message, batch } = delivery({
      version: 1,
      operationId: crypto.randomUUID(),
    });
    await createWorker({ fetch }).queue(batch, {} as Env);
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(message.ack).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

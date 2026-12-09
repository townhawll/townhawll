import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { loadGroqEnvironment } from "@townhawll/config/groq-env";
import { createGroqClient } from "./client.ts";
import { createGroqRouter, eligibleGroqCredentials } from "./router.ts";
import { groqConfig, testCooldowns } from "./fixtures.ts";
import { groqFailureCooldown, groqResetMilliseconds } from "./limits.ts";
import {
  unknownGroqUsage,
  estimateGroqCost,
  type GroqAttemptReceipt,
} from "./contracts.ts";

const config = groqConfig;
const schema = z.strictObject({ status: z.literal("ok") });
const request = () => ({
  messages: [
    {
      role: "user" as const,
      content: "Return the structured connectivity marker.",
    },
  ],
  requestId: randomUUID(),
  schemaName: "connectivity",
  schema,
});
const success = (
  content = '{"status":"ok"}',
  extra: Record<string, unknown> = {},
) =>
  Response.json(
    { choices: [{ message: { content }, finish_reason: "stop" }], ...extra },
    { headers: { "x-request-id": "request-123" } },
  );
const logger = () => ({ info: vi.fn() });
const adapter = (fetch: typeof globalThis.fetch, cooldowns = testCooldowns()) =>
  createGroqClient(config(), { fetch, cooldowns, logger: logger() });
const block = (
  scope: "ORGANIZATION" | "PROJECT" | "CREDENTIAL",
  until: number,
) => ({
  scope,
  until: new Date(until).toISOString(),
  resetRequestsAt: null,
  resetTokensAt: null,
});

describe("unified Groq configuration", () => {
  it("supports single/multiple organization credentials and explicit disabled/workload metadata", () => {
    const one = config().credentials[0]!;
    const value = loadGroqEnvironment({
      GROQ_CREDENTIALS_JSON: JSON.stringify([
        { ...one, enabled: false, workloads: ["KEYWORDS"] },
      ]),
    });
    expect(value.credentials[0]).toMatchObject({
      id: "key-a",
      organizationId: "org_a",
      enabled: false,
      workloads: ["KEYWORDS"],
    });
    expect(config().credentials).toHaveLength(2);
    expect(config()).not.toHaveProperty("primaryCredentialId");
  });
  it.each([
    {},
    { GROQ_CREDENTIALS_JSON: "not json" },
    {
      GROQ_CREDENTIALS_JSON: JSON.stringify([
        { id: "no-org", apiKey: "gsk_" + "a".repeat(35) },
      ]),
    },
    {
      GROQ_CREDENTIALS_JSON: JSON.stringify([
        config().credentials[0],
        config().credentials[0],
      ]),
    },
    {
      GROQ_CREDENTIALS_JSON: JSON.stringify([
        { ...config().credentials[0], apiKey: "bad" },
      ]),
    },
    {
      GROQ_CREDENTIALS_JSON: JSON.stringify(config().credentials),
      GROQ_PRIMARY_CREDENTIAL_ID: "key-a",
    },
    {
      GROQ_CREDENTIALS_JSON: JSON.stringify(config().credentials),
      GROQ_API_KEY: "private",
    },
  ])(
    "rejects ambiguous/malformed config without reflecting values",
    (environment) => {
      let failure: unknown;
      try {
        loadGroqEnvironment(environment);
      } catch (error) {
        failure = error;
      }
      expect(String(failure)).toContain("Invalid Groq configuration");
      expect(String(failure)).not.toContain(config().credentials[0]!.apiKey);
    },
  );
});

describe("deterministic shared-state Groq router", () => {
  it("sorts by priority then stable ID regardless of configuration order", async () => {
    const c = config();
    c.credentials.reverse();
    expect(
      (await createGroqRouter(c.credentials, testCooldowns()).select()).id,
    ).toBe("key-a");
    c.credentials.forEach((entry) => {
      entry.priority = 10;
    });
    expect(eligibleGroqCredentials(c.credentials, {}).map((e) => e.id)).toEqual(
      ["key-a", "key-b"],
    );
  });
  it("shares organization blocks across keys but leaves unrelated organizations eligible", async () => {
    const c = config(),
      sibling = {
        ...c.credentials[0]!,
        id: "key-a2",
        apiKey: "gsk_" + "c".repeat(35),
      };
    const router = createGroqRouter(
      [...c.credentials, sibling],
      testCooldowns(),
    );
    await router.block(
      c.credentials[0]!,
      block("ORGANIZATION", Date.now() + 60000),
    );
    expect((await router.select()).organizationId).toBe("org_b");
    await expect(
      router.select({ credentialIds: ["key-a2"] }),
    ).rejects.toMatchObject({
      code: "NO_ELIGIBLE_CREDENTIAL",
      retryable: true,
    });
  });
  it("isolates project and credential blocks and reuses recovered scopes", async () => {
    let now = Date.now();
    const c = config(),
      sibling = { ...c.credentials[0]!, id: "key-a2", projectId: "other" };
    const store = testCooldowns(),
      router = createGroqRouter([c.credentials[0]!, sibling], store, () => now);
    await router.block(c.credentials[0]!, block("PROJECT", now + 1000));
    expect((await router.select()).id).toBe("key-a2");
    now += 1001;
    expect((await router.select()).id).toBe("key-a");
    await router.block(c.credentials[0]!, block("CREDENTIAL", now + 1000));
    expect((await router.select()).id).toBe("key-a2");
  });
  it("applies enabled flags and workload/explicit assignment through the same selector", async () => {
    const c = config();
    c.credentials[0]!.workloads = ["KEYWORDS"];
    const router = createGroqRouter(c.credentials, testCooldowns());
    expect((await router.select()).id).toBe("key-b");
    expect((await router.select({ workload: "KEYWORDS" })).id).toBe("key-a");
    expect((await router.select({ credentialIds: ["key-b"] })).id).toBe(
      "key-b",
    );
    c.credentials.forEach((e) => {
      e.enabled = false;
    });
    await expect(router.select()).rejects.toMatchObject({
      code: "NO_ELIGIBLE_CREDENTIAL",
      retryAfterMs: null,
    });
  });
  it("fails closed if shared state cannot be read, rather than using a private local fallback", async () => {
    await expect(
      createGroqRouter(config().credentials, {
        read: () => Promise.reject(new Error("private")),
        extend: () => Promise.resolve(),
      }).select(),
    ).rejects.toMatchObject({ code: "ROUTING_UNAVAILABLE" });
  });
});

describe("Groq reset and failure scope", () => {
  it("parses actual Groq duration headers and honors exhausted reset/Retry-After without inventing quota", () => {
    expect(groqResetMilliseconds("2m59.56s")).toBe(179560);
    expect(groqResetMilliseconds("7.66s")).toBe(7660);
    expect(groqResetMilliseconds("bad")).toBeNull();
    const now = Date.now(),
      c = config().credentials[0]!;
    const result = groqFailureCooldown(
      429,
      2000,
      {
        remainingRequests: "100",
        remainingTokens: "0",
        resetRequests: "24h",
        resetTokens: "7.66s",
      },
      c,
      null,
      now,
    )!;
    expect(Date.parse(result.until) - now).toBe(7660);
    expect(result.scope).toBe("ORGANIZATION");
    const project = groqFailureCooldown(
      429,
      null,
      {
        remainingRequests: null,
        remainingTokens: null,
        resetRequests: null,
        resetTokens: null,
      },
      c,
      { error: { message: "Rate limit reached for project production" } },
      now,
    )!;
    expect(project.scope).toBe("PROJECT");
  });
});

describe("Groq routed structured generation", () => {
  it("automatically fails over from an exhausted organization and records distinct actual attempts", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "retry-after": "60" } }),
      )
      .mockResolvedValueOnce(
        success(undefined, {
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
            completion_tokens_details: { reasoning_tokens: 3 },
            prompt_tokens_details: { cached_tokens: 2 },
          },
        }),
      );
    const receipts: GroqAttemptReceipt[] = [],
      log = logger();
    const result = await createGroqClient(config(), {
      fetch,
      cooldowns: testCooldowns(),
      logger: log,
    }).generateStructured({
      ...request(),
      onAttempt: (r) => {
        receipts.push(r);
        return Promise.resolve();
      },
    });
    expect(
      receipts.map((r) => [r.credentialId, r.organizationId, r.sequence]),
    ).toEqual([
      ["key-a", "org_a", 1],
      ["key-b", "org_b", 2],
    ]);
    expect(receipts[0]!.usage).toEqual(unknownGroqUsage());
    expect(receipts[0]!.cooldown!.scope).toBe("ORGANIZATION");
    expect(result.receipt.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      reasoningTokens: 3,
      cachedInputTokens: 2,
    });
    expect(result.data).toEqual({ status: "ok" });
    for (const [index, c] of config().credentials.entries())
      expect(
        new Headers(fetch.mock.calls[index]![1]!.headers).get("authorization"),
      ).toBe(`Bearer ${c.apiKey}`);
    const safe = JSON.stringify({ receipts, logs: log.info.mock.calls });
    for (const c of config().credentials) expect(safe).not.toContain(c.apiKey);
    expect(safe).not.toContain("Return the structured connectivity marker");
  });
  it("shares cooldown observations between independently constructed clients", async () => {
    const store = testCooldowns(),
      first = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response(null, { status: 429 }));
    await expect(
      adapter(first, store).generateStructured({
        ...request(),
        routing: { credentialIds: ["key-a"] },
      }),
    ).rejects.toMatchObject({ code: "NO_ELIGIBLE_CREDENTIAL" });
    const second = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(success());
    expect(
      (await adapter(second, store).generateStructured(request())).receipt
        .credentialId,
    ).toBe("key-b");
  });
  it("blocks queued requests before sending another request to an exhausted organization", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation((_url, init) => {
        const isA =
          new Headers(init!.headers).get("authorization") ===
          `Bearer ${config().credentials[0]!.apiKey}`;
        return Promise.resolve(
          isA ? new Response(null, { status: 429 }) : success(),
        );
      });
    const client = adapter(fetch);
    const results = await Promise.all([
      client.generateStructured(request()),
      client.generateStructured(request()),
    ]);
    expect(results.map((r) => r.receipt.organizationId)).toEqual([
      "org_b",
      "org_b",
    ]);
    expect(
      fetch.mock.calls.filter(
        ([, init]) =>
          new Headers(init!.headers).get("authorization") ===
          `Bearer ${config().credentials[0]!.apiKey}`,
      ),
    ).toHaveLength(1);
  });
  it("includes shared routing-state reads in the request deadline", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createGroqClient(config(), {
      fetch,
      logger: logger(),
      cooldowns: {
        read: () => new Promise(() => undefined),
        extend: () => Promise.resolve(),
      },
    });
    await expect(
      client.generateStructured({ ...request(), timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("preserves uncertainty when headers arrive but the body times out", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("{"));
          },
        }),
      ),
    );
    await expect(
      adapter(fetch).generateStructured({ ...request(), timeoutMs: 20 }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      receipt: { httpStatus: 200, outcomeUncertain: true },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("reports no eligible credentials and the earliest reset when every organization is exhausted", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(null, { status: 429, headers: { "retry-after": "30" } }),
        ),
      );
    await expect(
      adapter(fetch).generateStructured(request()),
    ).rejects.toMatchObject({
      code: "NO_ELIGIBLE_CREDENTIAL",
      retryable: true,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("blocks only a rejected credential on authentication failure and can use a valid sibling", async () => {
    const c = config();
    c.credentials[1]!.organizationId = "org_a";
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(success());
    const receipts: GroqAttemptReceipt[] = [];
    await createGroqClient(c, {
      fetch,
      cooldowns: testCooldowns(),
      logger: logger(),
    }).generateStructured({
      ...request(),
      onAttempt: (r) => {
        receipts.push(r);
        return Promise.resolve();
      },
    });
    expect(receipts[0]).toMatchObject({
      errorCode: "AUTHENTICATION",
      cooldown: { scope: "CREDENTIAL" },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("uses another project only when the provider explicitly identifies a project limit", async () => {
    const c = config();
    c.credentials[1]!.organizationId = "org_a";
    c.credentials[1]!.projectId = "secondary";
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: "Rate limit reached for project production" } },
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(success());
    expect(
      (
        await createGroqClient(c, {
          fetch,
          cooldowns: testCooldowns(),
          logger: logger(),
        }).generateStructured(request())
      ).receipt.projectId,
    ).toBe("secondary");
  });
  it("bounds failover without trying every configured organization", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(null, { status: 429 }));
    await expect(
      adapter(fetch).generateStructured({ ...request(), maxAttempts: 1 }),
    ).rejects.toMatchObject({ code: "ATTEMPT_LIMIT" });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it.each([
    ["garbage", "INVALID_JSON"],
    ['{"status":"wrong"}', "SCHEMA_INVALID"],
  ])(
    "never bounces semantic failures across credentials",
    async (content, code) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(success(content, { usage: { total_tokens: 12 } }));
      await expect(
        adapter(fetch).generateStructured(request()),
      ).rejects.toMatchObject({
        code,
        receipt: { usage: { totalTokens: 12 } },
      });
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("bounds transient retries using the same eligible credential", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(success());
    expect(
      (
        await adapter(fetch).generateStructured({
          ...request(),
          maxAttempts: 2,
        })
      ).receipt.sequence,
    ).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["json_validate_failed", "SCHEMA_INVALID"],
    ["invalid_request_error", "INVALID_REQUEST"],
  ])(
    "classifies a Groq 400 with %s without retrying or exposing the body",
    async (providerCode, code) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        Response.json(
          {
            error: {
              code: providerCode,
              message: "private prompt",
              failed_generation: "private content",
            },
          },
          { status: 400 },
        ),
      );
      const receipts: GroqAttemptReceipt[] = [];
      await expect(
        adapter(fetch).generateStructured({
          ...request(),
          onAttempt: (receipt) => {
            receipts.push(receipt);
            return Promise.resolve();
          },
        }),
      ).rejects.toMatchObject({ code, retryable: false });
      expect(receipts[0]).toMatchObject({ httpStatus: 400, errorCode: code });
      expect(JSON.stringify(receipts)).not.toContain("private");
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("keeps configured settings when applying partial overrides and sends strict structured output", async () => {
    const c = config();
    c.settings.model = "openai/gpt-oss-20b";
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(success());
    await createGroqClient(c, {
      fetch,
      cooldowns: testCooldowns(),
      logger: logger(),
    }).generateStructured({ ...request(), settings: { temperature: 0 } });
    const body = fetch.mock.calls[0]![1]!.body;
    if (typeof body !== "string") throw new Error("Expected JSON request");
    expect(JSON.parse(body)).toMatchObject({
      model: c.settings.model,
      temperature: 0,
      response_format: { type: "json_schema", json_schema: { strict: true } },
    });
  });
  it("cancels/timeouts without blind rebilling and preserves unknown usage", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener(
            "abort",
            () => reject(new Error("private")),
            { once: true },
          );
        }),
    );
    await expect(
      adapter(fetch).generateStructured({ ...request(), timeoutMs: 20 }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      receipt: { outcomeUncertain: true, usage: { totalTokens: null } },
    });
    expect(fetch).toHaveBeenCalledOnce();
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter(fetch).generateStructured({
        ...request(),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("enforces byte limits and distinguishes truncated output", async () => {
    await expect(
      adapter(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValue(
            new Response("x", { headers: { "content-length": "600000" } }),
          ),
      ).generateStructured(request()),
    ).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE" });
    await expect(
      adapter(
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          Response.json({
            choices: [{ message: { content: "{}" }, finish_reason: "length" }],
          }),
        ),
      ).generateStructured(request()),
    ).rejects.toMatchObject({ code: "TRUNCATED" });
  });
  it("stops before sending on intent persistence failure and before failover on receipt failure", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(null, { status: 429 }));
    await expect(
      adapter(fetch).generateStructured({
        ...request(),
        beforeAttempt: () => Promise.reject(new Error("private")),
      }),
    ).rejects.toMatchObject({ code: "RECEIPT_UNAVAILABLE" });
    expect(fetch).not.toHaveBeenCalled();
    await expect(
      adapter(fetch).generateStructured({
        ...request(),
        onAttempt: () => Promise.reject(new Error("private")),
      }),
    ).rejects.toMatchObject({ code: "RECEIPT_UNAVAILABLE" });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("does not double-count reasoning and leaves missing prices/usage unknown", () => {
    expect(
      estimateGroqCost(
        {
          inputTokens: 100,
          outputTokens: 40,
          totalTokens: 140,
          reasoningTokens: 30,
          cachedInputTokens: 50,
        },
        {
          inputPerMillionUsd: 1,
          outputPerMillionUsd: 2,
          cachedInputPerMillionUsd: 0.5,
        },
      ),
    ).toBeCloseTo(0.000155);
    expect(estimateGroqCost(unknownGroqUsage(), undefined)).toBeNull();
  });
});

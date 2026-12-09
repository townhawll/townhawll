import { afterEach, describe, expect, it, vi } from "vitest";
import * as connections from "../../../packages/cache/src/client.ts";
import { createWorkerCache, RedisRuntimeError } from "@townhawll/cache/worker";
import {
  redisDiagnostic,
  redisConnectionContext,
} from "../../../packages/cache/src/redis-diagnostics.ts";

afterEach(() => vi.restoreAllMocks());
const context = { transport: "TLS", endpoint: "OTHER" } as const;
describe("safe Redis failure diagnostics", () => {
  it.each([
    ["WRONGPASS invalid username-password pair", undefined, "AUTHENTICATION"],
    ["NOAUTH Authentication required", undefined, "AUTHENTICATION"],
    [
      "NOPERM this user has no permissions to run EVAL",
      undefined,
      "ACCESS_DENIED",
    ],
    ["certificate verify failed", "CERT_HAS_EXPIRED", "TLS"],
    ["getaddrinfo failed", "ENOTFOUND", "DNS"],
    ["connect failed", "ECONNREFUSED", "CONNECTION_REFUSED"],
    ["Connection timeout", "ETIMEDOUT", "TIMEOUT"],
    [
      "Cannot perform I/O on behalf of a different request",
      undefined,
      "CONNECTION_LIFECYCLE",
    ],
    [
      "proxy request failed, cannot connect to destination",
      undefined,
      "SOCKET_COMPATIBILITY",
    ],
    ["ERR unknown command 'EVAL'", undefined, "UNSUPPORTED_COMMAND"],
    ["ERR Error running script user_script:3", undefined, "LUA_SCRIPT"],
    ["Socket closed unexpectedly", "ECONNRESET", "CONNECTION"],
  ])(
    "classifies %s without copying its private content",
    (message, code, category) => {
      const error = Object.assign(
        new Error(
          `${message}; rediss://alice:private-password@private-host:6379; gsk_private_value`,
        ),
        { code },
      );
      const result = redisDiagnostic("CONNECT", error, context);
      expect(result.category).toBe(category);
      expect(result.errorType).toBe("Error");
      expect(JSON.stringify(result)).not.toMatch(
        /alice|private-password|private-host|gsk_private_value|rediss:\/\//,
      );
    },
  );
  it("inspects bounded nested causes and refuses arbitrary names/codes", () => {
    const error = new AggregateError([
      new Error("private value", {
        cause: Object.assign(new Error("WRONGPASS secret"), {
          code: "private-code",
        }),
      }),
    ]);
    error.name = "private-name";
    expect(redisDiagnostic("CONNECT", error, context)).toMatchObject({
      category: "AUTHENTICATION",
      errorType: "UnknownError",
      systemCode: "UNKNOWN",
    });
  });
  it("describes transport and loopback without including the address", () => {
    expect(redisConnectionContext("redis://localhost:6379")).toEqual({
      transport: "TCP",
      endpoint: "LOOPBACK",
    });
    expect(
      redisConnectionContext("rediss://alice:secret@example.invalid:6380"),
    ).toEqual(context);
    expect(redisConnectionContext("invalid")).toEqual({
      transport: "UNKNOWN",
      endpoint: "UNKNOWN",
    });
  });
  it.each([
    ["", "MISSING_CONFIGURATION"],
    ["https://example.invalid/secret", "INVALID_URL"],
    ["redis://example.invalid/not-a-db-number", "INVALID_URL"],
  ])("classifies configuration errors before connecting", (url, category) => {
    try {
      createWorkerCache(url);
      throw new Error("Expected configuration failure.");
    } catch (error) {
      expect(error).toBeInstanceOf(RedisRuntimeError);
      expect((error as RedisRuntimeError).diagnostic).toMatchObject({
        stage: "CONFIGURATION",
        category,
      });
    }
  });
  it("retains CONNECT stage when the connection fails inside an extend", async () => {
    const client = connections.createRedisConnection("redis://127.0.0.1:1");
    vi.spyOn(client, "connect").mockRejectedValue(
      Object.assign(new Error("private connection detail"), {
        code: "ECONNREFUSED",
      }),
    );
    vi.spyOn(connections, "createRedisConnection").mockReturnValue(client);
    const cache = createWorkerCache("redis://127.0.0.1:1");
    await expect(
      cache.cooldowns.extend("test", Date.now() + 1000),
    ).rejects.toMatchObject({
      diagnostic: {
        stage: "CONNECT",
        category: "CONNECTION_REFUSED",
        endpoint: "LOOPBACK",
      },
    });
    await cache.close();
  });
  it("distinguishes read commands, Lua execution and cleanup failures", async () => {
    const client = connections.createRedisConnection(
      "rediss://example.invalid:6380",
    );
    Object.defineProperty(client, "isReady", { get: () => true });
    vi.spyOn(client, "mGet").mockRejectedValue(
      new Error("NOPERM private command context"),
    );
    vi.spyOn(client, "eval").mockRejectedValue(
      new Error("ERR Error running script user_script:1 private context"),
    );
    vi.spyOn(client, "close").mockRejectedValue(
      new Error("Socket closed unexpectedly private context"),
    );
    vi.spyOn(connections, "createRedisConnection").mockReturnValue(client);
    const cache = createWorkerCache("rediss://example.invalid:6380");
    await expect(cache.cooldowns.read(["test"])).rejects.toMatchObject({
      diagnostic: { stage: "COOLDOWN_READ", category: "ACCESS_DENIED" },
    });
    await expect(
      cache.cooldowns.extend("test", Date.now() + 1000),
    ).rejects.toMatchObject({
      diagnostic: { stage: "COOLDOWN_EXTEND", category: "LUA_SCRIPT" },
    });
    await expect(cache.close()).rejects.toMatchObject({
      diagnostic: { stage: "CLOSE", category: "CONNECTION" },
    });
  });
});

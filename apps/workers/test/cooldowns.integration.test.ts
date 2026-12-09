import { createHash, randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { createWorkerCache } from "@townhawll/cache/worker";
import { createRedisConnection } from "../../../packages/cache/src/client.ts";

const enabled = process.env.TOWNHAWLL_WORKER_INTEGRATION === "1";
if (
  enabled &&
  !["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(process.env.REDIS_URL ?? "").hostname,
  )
)
  throw new Error("Cooldown integration tests require local Redis.");

describe.skipIf(!enabled)("shared Redis cooldown lifecycle", () => {
  it("extends atomically across scoped clients, expires in Redis and isolates unrelated scopes", async () => {
    const url = process.env.REDIS_URL!,
      first = createWorkerCache(url),
      second = createWorkerCache(url),
      redis = createRedisConnection(url);
    const scope = `queue-test:${randomUUID()}`,
      other = `queue-test:${randomUUID()}`;
    const key = `provider-cooldown:${createHash("sha256").update(scope).digest("hex")}`;
    try {
      await redis.connect();
      const time = await redis.sendCommand<string[]>(["TIME"]);
      const now = Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000),
        until = now + 3000;
      await Promise.all([
        first.cooldowns.extend(scope, until),
        second.cooldowns.extend(scope, now + 1000),
      ]);
      expect(await second.cooldowns.read([scope, other])).toEqual([
        until,
        null,
      ]);
      expect(await redis.pTTL(key)).toBeGreaterThan(0);
      await first.close();
      // Observe actual Redis expiry; elapsed sleeps are not evidence of expiry.
      await expect
        .poll(() => redis.pTTL(key), { timeout: 6000, interval: 50 })
        .toBe(-2);
      expect(await second.cooldowns.read([scope, other])).toEqual([null, null]);
    } finally {
      await Promise.allSettled([first.close(), second.close()]);
      if (redis.isOpen) redis.destroy();
    }
  });
});

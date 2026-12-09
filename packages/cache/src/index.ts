import { createHash } from "node:crypto";

import { getConnectedClient } from "./client.ts";

const FIXED_WINDOW_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
return {count, ttl}
`;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function takeRateLimit(input: {
  namespace: string;
  signal: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const client = await getConnectedClient();
  const signalHash = createHash("sha256").update(input.signal).digest("hex");
  const key = `rate-limit:${input.namespace}:${signalHash}`;
  const result = await client.eval(FIXED_WINDOW_SCRIPT, {
    keys: [key],
    arguments: [String(input.windowSeconds * 1_000)],
  });

  if (
    !Array.isArray(result) ||
    typeof result[0] !== "number" ||
    typeof result[1] !== "number"
  ) {
    throw new Error("Redis returned an invalid rate-limit result.");
  }

  const [count, ttlMilliseconds] = result;

  return {
    allowed: count <= input.limit,
    remaining: Math.max(0, input.limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil(ttlMilliseconds / 1_000)),
  };
}

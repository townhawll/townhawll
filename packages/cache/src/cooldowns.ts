import { createHash } from "node:crypto";
import { getConnectedClient } from "./client.ts";

const key = (scope: string) =>
  `provider-cooldown:${createHash("sha256").update(scope).digest("hex")}`;
// Concurrent observations can extend a cooldown, never shorten another worker's block.
const EXTEND = `
local current=tonumber(redis.call('GET',KEYS[1]) or '0')
local untilAt=math.max(current,tonumber(ARGV[1]))
local now=redis.call('TIME')
local nowMs=tonumber(now[1])*1000+math.floor(tonumber(now[2])/1000)
if untilAt>nowMs then redis.call('SET',KEYS[1],tostring(untilAt),'PX',math.ceil(untilAt-nowMs)) end
return untilAt
`;
export function createProviderCooldownStore(
  connection: typeof getConnectedClient,
) {
  async function readProviderCooldowns(
    scopes: readonly string[],
  ): Promise<(number | null)[]> {
    if (!scopes.length) return [];
    if (scopes.length > 64 || scopes.some((s) => s.length > 512))
      throw new Error("Invalid cooldown scopes.");
    const values = await (await connection()).mGet(scopes.map(key));
    return values.map((v) =>
      v !== null && Number.isSafeInteger(Number(v)) ? Number(v) : null,
    );
  }
  async function extendProviderCooldown(
    scope: string,
    until: number,
  ): Promise<void> {
    if (scope.length > 512 || !Number.isSafeInteger(until) || until <= 0)
      throw new Error("Invalid cooldown interval.");
    await (
      await connection()
    ).eval(EXTEND, { keys: [key(scope)], arguments: [String(until)] });
  }
  return { read: readProviderCooldowns, extend: extendProviderCooldown };
}

const defaultStore = createProviderCooldownStore(getConnectedClient);
export const readProviderCooldowns = defaultStore.read;
export const extendProviderCooldown = defaultStore.extend;

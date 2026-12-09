import { createRedisConnection } from "./client.ts";
import { createProviderCooldownStore } from "./cooldowns.ts";
import {
  RedisRuntimeError,
  redisConnectionContext,
  redisRuntimeError,
} from "./redis-diagnostics.ts";
export { RedisRuntimeError } from "./redis-diagnostics.ts";

/** One instance per Worker invocation, sharing Redis state but never socket objects. */
export function createWorkerCache(redisUrl: string) {
  const context = redisConnectionContext(redisUrl);
  let client: ReturnType<typeof createRedisConnection>;
  try {
    client = createRedisConnection(redisUrl);
  } catch (error) {
    const failure = redisRuntimeError("CONFIGURATION", error, context);
    throw new RedisRuntimeError({
      ...failure.diagnostic,
      category: !redisUrl.trim()
        ? "MISSING_CONFIGURATION"
        : context.transport === "UNKNOWN" ||
            (error instanceof Error &&
              /invalid (url|protocol|pathname|port|database)/i.test(
                error.message,
              ))
          ? "INVALID_URL"
          : failure.diagnostic.category,
    });
  }
  let connecting: Promise<typeof client> | undefined;
  async function connection() {
    if (client.isReady) return client;
    connecting ??= client
      .connect()
      .then(() => client)
      .catch((error) => {
        throw redisRuntimeError("CONNECT", error, context);
      });
    return connecting;
  }
  const store = createProviderCooldownStore(connection);
  return {
    cooldowns: {
      async read(scopes: readonly string[]) {
        try {
          return await store.read(scopes);
        } catch (error) {
          throw redisRuntimeError("COOLDOWN_READ", error, context);
        }
      },
      async extend(scope: string, until: number) {
        try {
          await store.extend(scope, until);
        } catch (error) {
          throw redisRuntimeError("COOLDOWN_EXTEND", error, context);
        }
      },
    },
    async close() {
      // Destruction also handles a failed/partially established connection.
      try {
        if (client.isReady) await client.close();
        else if (client.isOpen) client.destroy();
      } catch (error) {
        throw redisRuntimeError("CLOSE", error, context);
      }
    },
  };
}

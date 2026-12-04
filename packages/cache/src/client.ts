import { loadRedisEnvironment } from "@townhawll/config/server-env";
import { createClient } from "redis";
type RedisClient = ReturnType<typeof createClient>;

export function createRedisConnection(redisUrl: string) {
  const { REDIS_URL } = loadRedisEnvironment({ REDIS_URL: redisUrl });
  const client = createClient({
    url: REDIS_URL,
    socket: {
      connectTimeout: 2_000,
      reconnectStrategy: (retries) => (retries >= 1 ? false : 100),
    },
  });
  client.on("error", () => {
    // Callers handle failures. Never log connection strings or Redis command data.
  });
  return client;
}

const globalForCache = globalThis as typeof globalThis & {
  townhawllRedis?: RedisClient;
  townhawllRedisConnection?: Promise<RedisClient>;
};

function getClient(): RedisClient {
  if (globalForCache.townhawllRedis) {
    return globalForCache.townhawllRedis;
  }

  const { REDIS_URL } = loadRedisEnvironment();
  const client = createRedisConnection(REDIS_URL);

  globalForCache.townhawllRedis = client;
  return client;
}

export async function getConnectedClient(): Promise<RedisClient> {
  const client = getClient();

  if (client.isReady) {
    return client;
  }

  globalForCache.townhawllRedisConnection ??= client
    .connect()
    .then(() => client)
    .catch((error: unknown) => {
      if (client.isOpen) client.destroy();
      if (globalForCache.townhawllRedis === client) {
        delete globalForCache.townhawllRedis;
      }
      throw error;
    })
    .finally(() => {
      delete globalForCache.townhawllRedisConnection;
    });

  return globalForCache.townhawllRedisConnection;
}

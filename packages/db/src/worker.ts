import { PrismaPg } from "@prisma/adapter-pg";
// Both generated runtimes share one schema/type surface; workerd selects static WASM.
import { PrismaClient } from "@townhawll/db/runtime-client";

/** Call inside a Worker invocation. Never cache the client or its sockets globally. */
export function createWorkerDatabase(hyperdrive: {
  connectionString: string;
}): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: hyperdrive.connectionString,
    max: 2,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 5000,
  });
  return new PrismaClient({ adapter });
}

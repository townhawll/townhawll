import { loadStorageEnvironment } from "@townhawll/config/server-env";

import { createLocalStorage } from "./local.ts";
import { createR2PrivateStorage, createR2Storage } from "./r2.ts";
import type { ObjectStorage, PrivateObjectStorage } from "./types.ts";

let storagePromise: Promise<ObjectStorage> | undefined;
let privateStoragePromise: Promise<PrivateObjectStorage> | undefined;

export function createStorage(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<ObjectStorage> {
  const config = loadStorageEnvironment(environment);
  if (config.driver === "local") return createLocalStorage();
  return Promise.resolve(createR2Storage(config));
}

export function getStorage(): Promise<ObjectStorage> {
  storagePromise ??= createStorage();
  return storagePromise;
}

export async function createPrivateStorage(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<PrivateObjectStorage> {
  const config = loadStorageEnvironment(environment);
  if (config.driver === "local") {
    const storage = await createLocalStorage({ privateDirectory: true });
    return {
      async uploadObject(input) {
        await storage.uploadObject(input);
      },
      deleteObject: (key) => storage.deleteObject(key),
      readObject: (key) => storage.readObject(key),
    };
  }
  const bucketName = environment.R2_PRIVATE_BUCKET_NAME?.trim();
  if (!bucketName || bucketName === config.bucketName)
    throw new Error(
      "Private storage requires a separate R2_PRIVATE_BUCKET_NAME.",
    );
  return createR2PrivateStorage({ ...config, bucketName });
}

export function getPrivateStorage(): Promise<PrivateObjectStorage> {
  privateStoragePromise ??= createPrivateStorage();
  return privateStoragePromise;
}

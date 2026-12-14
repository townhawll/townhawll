import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { StorageError } from "./errors.ts";
import { assertSafeObjectKey, buildPublicObjectUrl } from "./keys.ts";
import type {
  ObjectStorage,
  PrivateObjectStorage,
  UploadObjectInput,
} from "./types.ts";
import { createR2Client } from "./r2-client.ts";

type BucketConfig = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
};

function objectWrites(
  config: BucketConfig,
  client: ReturnType<typeof createR2Client>,
) {
  return {
    async uploadObject(input: UploadObjectInput) {
      assertSafeObjectKey(input.key);
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: config.bucketName,
            Key: input.key,
            Body: input.body,
            ContentType: input.contentType,
            CacheControl: input.cacheControl,
            IfNoneMatch: "*",
          }),
          input.signal ? { abortSignal: input.signal } : undefined,
        );
      } catch (error) {
        throw new StorageError(
          "The object upload failed.",
          "OPERATION_FAILED",
          { cause: error },
        );
      }
    },
    async deleteObject(key: string) {
      assertSafeObjectKey(key);
      try {
        await client.send(
          new DeleteObjectCommand({ Bucket: config.bucketName, Key: key }),
        );
      } catch (error) {
        throw new StorageError(
          "The object deletion failed.",
          "OPERATION_FAILED",
          { cause: error },
        );
      }
    },
  };
}

export function createR2Storage(
  config: BucketConfig & { publicUrl: string },
): ObjectStorage {
  const writes = objectWrites(config, createR2Client(config));
  const getPublicUrl = (key: string) =>
    buildPublicObjectUrl(config.publicUrl, key);
  return {
    ...writes,
    driver: "r2",
    getPublicUrl,
    async uploadObject(input) {
      await writes.uploadObject(input);
      return { key: input.key, publicUrl: getPublicUrl(input.key) };
    },
  };
}

export function createR2PrivateStorage(
  config: BucketConfig,
): PrivateObjectStorage {
  const client = createR2Client(config);
  return {
    ...objectWrites(config, client),
    async readObject(key) {
      assertSafeObjectKey(key);
      try {
        const object = await client.send(
          new GetObjectCommand({ Bucket: config.bucketName, Key: key }),
        );
        if (!object.Body) return null;
        return {
          body: await object.Body.transformToByteArray(),
          contentType: object.ContentType ?? "application/octet-stream",
        };
      } catch (error) {
        if (error instanceof Error && error.name === "NoSuchKey") return null;
        throw new StorageError("The object read failed.", "OPERATION_FAILED", {
          cause: error,
        });
      }
    },
  };
}

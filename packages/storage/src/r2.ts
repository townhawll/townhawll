import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

import { StorageError } from "./errors.ts";
import { assertSafeObjectKey, buildPublicObjectUrl } from "./keys.ts";
import type { ObjectStorage } from "./types.ts";
import { createR2Client } from "./r2-client.ts";

export function createR2Storage(config: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}): ObjectStorage {
  const client = createR2Client(config);
  const getPublicUrl = (key: string) =>
    buildPublicObjectUrl(config.publicUrl, key);

  return {
    driver: "r2",
    getPublicUrl,
    async uploadObject(input) {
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
        );
      } catch (error) {
        throw new StorageError(
          "The object upload failed.",
          "OPERATION_FAILED",
          { cause: error },
        );
      }
      return { key: input.key, publicUrl: getPublicUrl(input.key) };
    },
    async deleteObject(key) {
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

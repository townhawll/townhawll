import { beforeEach, expect, test, vi } from "vitest";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createPrivateStorage } from "./config.ts";
import { createR2Storage } from "./r2.ts";

const send = vi.hoisted(() => vi.fn<(command: unknown) => Promise<unknown>>());
beforeEach(() => {
  send.mockReset();
});
vi.mock("@aws-sdk/client-s3", async (original) => {
  const actual = await original<typeof import("@aws-sdk/client-s3")>();
  return {
    ...actual,
    S3Client: class {
      send = send;
    },
  };
});

test("private R2 requires a dedicated bucket and serves bytes through the client", async () => {
  const environment = {
    NODE_ENV: "test",
    STORAGE_DRIVER: "r2",
    R2_ACCOUNT_ID: "account",
    R2_ACCESS_KEY_ID: "key",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_BUCKET_NAME: "public-media",
    R2_PUBLIC_URL: "https://media.example.com/",
  };
  await expect(createPrivateStorage(environment)).rejects.toThrow(
    "separate R2_PRIVATE_BUCKET_NAME",
  );
  await expect(
    createPrivateStorage({
      ...environment,
      R2_PRIVATE_BUCKET_NAME: "public-media",
    }),
  ).rejects.toThrow("separate R2_PRIVATE_BUCKET_NAME");
  const storage = await createPrivateStorage({
    ...environment,
    R2_PRIVATE_BUCKET_NAME: "private-media",
  });
  const key = "private/collections/id/cover/object.webp";
  const body = Uint8Array.of(1, 2);
  send.mockResolvedValueOnce({
    ContentType: "image/webp",
    Body: {
      transformToByteArray: () => Promise.resolve(body),
    },
  });
  expect(await storage.readObject(key)).toEqual({
    body,
    contentType: "image/webp",
  });
  const command = send.mock.lastCall?.[0];
  if (!(command instanceof GetObjectCommand))
    throw new Error("Expected a private object read.");
  expect(command.input).toEqual({ Bucket: "private-media", Key: key });
  send.mockRejectedValueOnce(new Error("Read failed"));
  await expect(storage.readObject(key)).rejects.toMatchObject({
    code: "OPERATION_FAILED",
  });
  send.mockRejectedValueOnce(
    Object.assign(new Error("Missing object"), { name: "NoSuchKey" }),
  );
  expect(await storage.readObject(key)).toBeNull();
});

test("R2 creates immutable objects with accurate MIME and cache headers", async () => {
  send.mockResolvedValue({ $metadata: {} });
  const storage = createR2Storage({
    accountId: "account",
    accessKeyId: "key",
    secretAccessKey: "secret",
    bucketName: "public-media",
    publicUrl: "https://media.example.com/",
  });
  const key = "users/12345678-1234-4234-8234-123456789012.webp";
  const result = await storage.uploadObject({
    key,
    body: Uint8Array.of(1),
    contentType: "image/webp",
    cacheControl: "public, max-age=31536000, immutable",
  });
  const command: unknown = send.mock.calls[0]?.[0];
  expect(command).toBeInstanceOf(PutObjectCommand);
  if (!(command instanceof PutObjectCommand))
    throw new Error("Expected immutable put.");
  expect(command.input).toMatchObject({
    Bucket: "public-media",
    Key: key,
    IfNoneMatch: "*",
    ContentType: "image/webp",
    CacheControl: "public, max-age=31536000, immutable",
  });
  expect(result.publicUrl).toBe(`https://media.example.com/${key}`);
  send.mockRejectedValueOnce(new Error("Precondition failed"));
  await expect(
    storage.uploadObject({
      key,
      body: Uint8Array.of(2),
      contentType: "image/webp",
    }),
  ).rejects.toMatchObject({ code: "OPERATION_FAILED" });
});

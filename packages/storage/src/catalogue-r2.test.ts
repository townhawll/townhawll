import { createHash } from "node:crypto";
import { PassThrough, Readable } from "node:stream";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";

import {
  catalogueObjectKey,
  createCatalogueR2Storage,
} from "./catalogue-r2.ts";
import { createStorage } from "./config.ts";

const env = {
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_ACCESS_KEY_ID: "test-key",
  R2_SECRET_ACCESS_KEY: "test-secret",
  R2_BUCKET_NAME: "catalogue-test",
  R2_PUBLIC_URL: "https://media.example",
};
const identity = {
  ownerType: "TITLE",
  ownerId: "title1",
  mediaAssetId: "asset1",
  mediaAssetVersionId: "version1",
} as const;
const key = catalogueObjectKey(identity, "CARD", "webp");
const cacheControl = "public, max-age=31536000, immutable";

function payload(bytes = Buffer.from("test bytes")) {
  return {
    key,
    bytes,
    byteSize: bytes.length,
    mimeType: "image/webp" as const,
    contentHash: createHash("sha256").update(bytes).digest("hex"),
  };
}

function httpError(status: number, name = "TestResponse") {
  return Object.assign(new Error(name), {
    name,
    $metadata: { httpStatusCode: status },
  });
}

type Command =
  PutObjectCommand | HeadObjectCommand | GetObjectCommand | DeleteObjectCommand;
function fakeR2(environment: NodeJS.ProcessEnv = env) {
  const objects = new Map<
    string,
    {
      Body: Buffer;
      ContentLength: number | undefined;
      ContentType: string | undefined;
      CacheControl: string | undefined;
      Metadata: Record<string, string> | undefined;
    }
  >();
  const send = vi.fn(
    (command: Command, options: { abortSignal: AbortSignal }) =>
      Promise.resolve().then(() => {
        options.abortSignal.throwIfAborted();
        const { Key } = command.input;
        if (!Key) throw new Error("Key missing");
        if (command instanceof PutObjectCommand) {
          if (command.input.IfNoneMatch !== "*")
            throw new Error("Unconditional write");
          if (objects.has(Key)) throw httpError(412);
          const { Body, ContentLength, ContentType, CacheControl, Metadata } =
            command.input;
          if (!(Body instanceof Uint8Array))
            throw new Error("Byte buffer required");
          objects.set(Key, {
            Body: Buffer.from(Body),
            ContentLength,
            ContentType,
            CacheControl,
            Metadata,
          });
          return {};
        }
        if (command instanceof DeleteObjectCommand) {
          if (!objects.delete(Key)) throw httpError(404, "NoSuchKey");
          return {};
        }
        const object = objects.get(Key);
        if (!object) throw httpError(404);
        if (command instanceof GetObjectCommand)
          return { Body: Readable.from([object.Body]) };
        return object;
      }),
  );
  const storage = createCatalogueR2Storage(environment, {
    send,
  } as unknown as Pick<S3Client, "send">);
  const puts = () =>
    send.mock.calls.filter(([command]) => command instanceof PutObjectCommand);
  return { storage, objects, send, puts };
}

describe("catalogue R2 storage", () => {
  it.each([
    {},
    { ...env, STORAGE_DRIVER: "local" },
    { ...env, R2_SECRET_ACCESS_KEY: "" },
    { ...env, R2_PUBLIC_URL: "" },
    { ...env, R2_ACCOUNT_ID: "bad" },
    { ...env, R2_BUCKET_NAME: "../avatar" },
    { ...env, R2_PUBLIC_URL: "http://media.example" },
    {
      ...env,
      R2_PUBLIC_URL: "https://user:pass@media.example/?secret=x",
    },
  ])("rejects invalid configuration with a safe error", (environment) => {
    expect(() => createCatalogueR2Storage(environment)).toThrow(
      "INVALID_CONFIGURATION",
    );
  });

  it("resolves avatar and catalogue URLs from the same storage settings", async () => {
    const shared = { ...env, STORAGE_DRIVER: "r2" };
    const avatars = await createStorage(shared);
    const catalogue = fakeR2(shared).storage;
    expect(avatars.driver).toBe("r2");
    expect(avatars.getPublicUrl("users/avatar.webp")).toBe(
      `${shared.R2_PUBLIC_URL}/users/avatar.webp`,
    );
    expect(catalogue.getPublicUrl(key)).toBe(`${shared.R2_PUBLIC_URL}/${key}`);
  });

  it("derives stable, distinct keys for owners, assets, versions and variants", () => {
    expect(key).toMatch(/^titles\/[a-f0-9-]{36}\.webp$/);
    expect(catalogueObjectKey({ ...identity }, "CARD", "webp")).toBe(key);
    const keys = [
      key,
      catalogueObjectKey(identity, "MASTER", "webp"),
      catalogueObjectKey(identity, "OPTIMIZED", "webp"),
      catalogueObjectKey({ ...identity, ownerId: "title2" }, "CARD", "webp"),
      catalogueObjectKey(
        { ...identity, mediaAssetId: "asset2" },
        "CARD",
        "webp",
      ),
      catalogueObjectKey(
        { ...identity, mediaAssetVersionId: "version2" },
        "CARD",
        "webp",
      ),
      catalogueObjectKey({ ...identity, ownerType: "SEASON" }, "CARD", "webp"),
      catalogueObjectKey(
        { ...identity, ownerType: "PERSON" },
        "OPTIMIZED",
        "webp",
      ),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[6]).toMatch(/^seasons\//);
    expect(keys[7]).toMatch(/^people\//);
    expect(() =>
      catalogueObjectKey({ ...identity, ownerId: "../bad" }, "CARD", "webp"),
    ).toThrow("Invalid catalogue media");
  });

  it("issues a conditional PUT with transport integrity and verifies HEAD without re-downloading", async () => {
    const { storage, send, puts } = fakeR2({
      ...env,
      R2_PUBLIC_URL: "https://media.example/art/",
    });
    const input = payload();
    await expect(storage.uploadObject(input)).resolves.toMatchObject({
      objectKey: key,
      disposition: "created",
      verification: "HEAD_METADATA",
      attempts: 1,
      publicUrl: `https://media.example/art/${key}`,
    });
    expect(puts()[0]?.[0].input).toMatchObject({
      Key: key,
      Bucket: "catalogue-test",
      IfNoneMatch: "*",
      ContentLength: input.byteSize,
      ContentType: "image/webp",
      CacheControl: cacheControl,
      Body: input.bytes,
      ContentMD5: createHash("md5").update(input.bytes).digest("base64"),
      Metadata: { sha256: input.contentHash },
    });
    expect(send.mock.calls.map(([command]) => command.constructor)).toEqual([
      PutObjectCommand,
      HeadObjectCommand,
    ]);
  });

  it("rejects unsafe keys and mismatched input before making any request", async () => {
    const { storage, send } = fakeR2();
    await expect(
      storage.deleteObject("users/avatar.webp"),
    ).rejects.toMatchObject({ code: "INVALID_KEY" });
    await expect(storage.inspectObject("../unsafe.webp")).rejects.toMatchObject(
      { code: "INVALID_KEY" },
    );
    await expect(
      storage.uploadObject({ ...payload(), contentHash: "incorrect" }),
    ).rejects.toMatchObject({ code: "INVALID_IMAGE_PAYLOAD" });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { ContentLength: 2 },
    { ContentType: "text/html" },
    { Metadata: { sha256: "wrong" } },
  ])(
    "fails verification on incorrect metadata without deleting the upload",
    async (mismatch) => {
      const { storage, send, objects } = fakeR2();
      const execute = send.getMockImplementation()!;
      send.mockImplementation(async (command, options) => {
        const response = await execute(command, options);
        return command instanceof HeadObjectCommand
          ? { ...response, ...mismatch }
          : response;
      });
      await expect(storage.uploadObject(payload())).rejects.toMatchObject({
        code: "VERIFY_FAILED",
        retryable: false,
        attempts: 1,
      });
      expect(objects.has(key)).toBe(true);
    },
  );

  it("recovers the stored bytes after an ambiguous timeout without issuing another PUT", async () => {
    const { storage, send, puts } = fakeR2();
    const execute = send.getMockImplementation()!;
    send.mockImplementationOnce(async (command, options) => {
      await execute(command, options);
      throw new DOMException("Test timeout", "TimeoutError");
    });
    await expect(storage.uploadObject(payload())).resolves.toMatchObject({
      disposition: "reused",
      verification: "DOWNLOADED_SHA256",
      attempts: 1,
      publicUrl: `${env.R2_PUBLIC_URL}/${key}`,
    });
    expect(puts()).toHaveLength(1);
  });

  it("classifies request timeouts and bounds transient PUT retries", async () => {
    const { storage, send, puts } = fakeR2();
    const execute = send.getMockImplementation()!;
    send.mockImplementation(async (command, options) => {
      if (command instanceof PutObjectCommand)
        throw new DOMException("Test timeout", "TimeoutError");
      return execute(command, options);
    });
    await expect(storage.uploadObject(payload())).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
      retryable: true,
      attempts: 2,
    });
    expect(puts()).toHaveLength(2);
  });

  it("passes the request deadline to the transport and stops a hung PUT", async () => {
    const { storage, send, puts } = fakeR2();
    const timeout = new AbortController();
    const deadline = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(timeout.signal);
    try {
      send.mockImplementationOnce(
        (_command, { abortSignal }) =>
          new Promise((_resolve, reject) =>
            abortSignal.addEventListener(
              "abort",
              () =>
                reject(
                  new DOMException(
                    "Aborted by the transport deadline",
                    "AbortError",
                  ),
                ),
              { once: true },
            ),
          ),
      );
      const pending = storage.uploadObject(payload());
      timeout.abort(new DOMException("Test deadline", "TimeoutError"));
      await expect(pending).resolves.toMatchObject({
        disposition: "created",
        attempts: 2,
      });
      expect(deadline).toHaveBeenCalledWith(10_000);
      expect(puts()[0]?.[1].abortSignal.aborted).toBe(true);
      expect(puts()[1]?.[1].abortSignal.aborted).toBe(false);
    } finally {
      deadline.mockRestore();
    }
  });

  it("retries a temporary HTTP failure, and does not retry an access error", async () => {
    const { storage, send, puts } = fakeR2();
    send.mockRejectedValueOnce(httpError(503));
    await expect(storage.uploadObject(payload())).resolves.toMatchObject({
      disposition: "created",
      attempts: 2,
    });
    expect(puts()).toHaveLength(2);
    send.mockReset().mockRejectedValue(httpError(403));
    await expect(storage.uploadObject(payload())).rejects.toMatchObject({
      code: "STORAGE_FORBIDDEN",
      retryable: false,
      attempts: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("cancels in-flight verification and releases the body stream", async () => {
    const { storage, send } = fakeR2();
    const stream = new PassThrough();
    const controller = new AbortController();
    send.mockImplementationOnce(() => {
      setImmediate(() => controller.abort());
      return Promise.resolve({ Body: stream });
    });
    await expect(
      storage.readObject(key, 8, controller.signal),
    ).rejects.toMatchObject({ code: "CANCELLED", retryable: false });
    expect(stream.destroyed).toBe(true);
    await expect(
      storage.uploadObject(payload(), controller.signal),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("atomically creates one object during concurrent retries and verifies the existing bytes", async () => {
    const { storage, send, objects } = fakeR2();
    const receipt = await Promise.all([
      storage.uploadObject(payload()),
      storage.uploadObject(payload()),
    ]);
    expect(receipt.map(({ disposition }) => disposition).sort()).toEqual([
      "created",
      "reused",
    ]);
    expect(
      send.mock.calls.filter(
        ([command]) => command instanceof GetObjectCommand,
      ),
    ).toHaveLength(1);
    await expect(
      storage.uploadObject(payload(Buffer.from("other bytes"))),
    ).rejects.toMatchObject({ code: "CONTENT_CONFLICT", retryable: false });
    expect(objects.get(key)?.Body).toEqual(payload().bytes);
    objects.get(key)!.Body.fill(0);
    await expect(storage.uploadObject(payload())).rejects.toMatchObject({
      code: "CONTENT_CONFLICT",
    });
  });

  it("reports missing objects and deletes only the exact selected key, safely on repeat", async () => {
    const { storage, objects, send } = fakeR2();
    expect(await storage.inspectObject(key)).toBeNull();
    await storage.uploadObject(payload());
    const other = catalogueObjectKey(identity, "MASTER", "webp");
    await storage.uploadObject({ ...payload(), key: other });
    await storage.deleteObject(key);
    await storage.deleteObject(key);
    expect([...objects.keys()]).toEqual([other]);
    send.mockRejectedValueOnce(httpError(503));
    await expect(storage.deleteObject(key)).rejects.toMatchObject({
      code: "DELETE_FAILED",
      retryable: true,
    });
  });
});

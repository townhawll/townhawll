import { createHash } from "node:crypto";
import { addAbortSignal, Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { loadStorageEnvironment } from "@townhawll/config/server-env";

import { isCatalogueObjectKey } from "./catalogue-key.ts";
import { buildPublicObjectUrl } from "./keys.ts";
import { createR2Client } from "./r2-client.ts";

export {
  catalogueObjectKey,
  type CatalogueMediaIdentity,
} from "./catalogue-key.ts";

type Stage = "configuration" | "upload" | "verify" | "delete";
type FailureCode =
  | "INVALID_CONFIGURATION"
  | "INVALID_KEY"
  | "INVALID_IMAGE_PAYLOAD"
  | "STORAGE_FORBIDDEN"
  | "REQUEST_TIMEOUT"
  | "CANCELLED"
  | "UPLOAD_FAILED"
  | "VERIFY_FAILED"
  | "CONTENT_CONFLICT"
  | "DELETE_FAILED";

export class CatalogueStorageError extends Error {
  override name = "CatalogueStorageError";
  readonly stage: Stage;
  readonly code: FailureCode;
  readonly retryable: boolean;
  readonly status?: number;
  attempts = 0;

  constructor(
    stage: Stage,
    code: FailureCode,
    retryable = false,
    status?: number,
  ) {
    super(`Catalogue storage ${stage} failed (${code}).`);
    this.stage = stage;
    this.code = code;
    this.retryable = retryable;
    if (status !== undefined) this.status = status;
  }
}

type ExpectedObject = Readonly<{
  key: string;
  byteSize: number;
  mimeType: "image/webp";
  contentHash: string;
}>;
type UploadInput = ExpectedObject & Readonly<{ bytes: Uint8Array }>;
export type CatalogueUploadReceipt = Readonly<{
  objectKey: string;
  publicUrl: string | null;
  attempts: number;
  durationMs: number;
}> &
  (
    | Readonly<{ disposition: "created"; verification: "HEAD_METADATA" }>
    | Readonly<{ disposition: "reused"; verification: "DOWNLOADED_SHA256" }>
  );

const cacheControl = "public, max-age=31536000, immutable";
const requestTimeoutMs = 10_000;
const maxAttempts = 2;
const transientStatus = new Set([408, 429, 500, 502, 503, 504]);
const transientCode = new Set([
  "TimeoutError",
  "SlowDown",
  "RequestTimeout",
  "NetworkingError",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ERR_STREAM_PREMATURE_CLOSE",
]);

function providerError(error: unknown) {
  return typeof error === "object" && error !== null
    ? (error as {
        name?: string;
        code?: string;
        $metadata?: { httpStatusCode?: number };
      })
    : {};
}

function isMissing(error: unknown) {
  const { name, $metadata } = providerError(error);
  return (
    name !== "NoSuchBucket" &&
    ($metadata?.httpStatusCode === 404 ||
      name === "NoSuchKey" ||
      name === "NotFound")
  );
}

function assertCatalogueKey(key: string, stage: Stage) {
  if (!isCatalogueObjectKey(key))
    throw new CatalogueStorageError(stage, "INVALID_KEY");
}

async function request<T>(
  stage: "upload" | "verify" | "delete",
  signal: AbortSignal | undefined,
  execute: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    combined.throwIfAborted();
    const result = await execute(combined);
    combined.throwIfAborted();
    return result;
  } catch (error) {
    if (signal?.aborted) throw new CatalogueStorageError(stage, "CANCELLED");
    const { name, code, $metadata } = providerError(error);
    const status = $metadata?.httpStatusCode;
    if (timeout.aborted || name === "TimeoutError" || code === "ETIMEDOUT")
      throw new CatalogueStorageError(stage, "REQUEST_TIMEOUT", true, status);
    if (error instanceof CatalogueStorageError) throw error;
    if (
      status === 401 ||
      status === 403 ||
      ["AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch"].includes(
        name ?? "",
      )
    )
      throw new CatalogueStorageError(
        stage,
        "STORAGE_FORBIDDEN",
        false,
        status,
      );
    const failure = {
      upload: "UPLOAD_FAILED",
      verify: "VERIFY_FAILED",
      delete: "DELETE_FAILED",
    } as const;
    throw new CatalogueStorageError(
      stage,
      failure[stage],
      transientStatus.has(status ?? 0) ||
        transientCode.has(name ?? "") ||
        transientCode.has(code ?? ""),
      status,
    );
  }
}

export function createCatalogueR2Storage(
  environment: NodeJS.ProcessEnv = process.env,
  clientOverride?: Pick<S3Client, "send">,
) {
  let config: ReturnType<typeof loadStorageEnvironment>;
  try {
    config = loadStorageEnvironment(environment);
  } catch {
    throw new CatalogueStorageError("configuration", "INVALID_CONFIGURATION");
  }
  if (
    config.driver !== "r2" ||
    !/^[a-f0-9]{32}$/i.test(config.accountId) ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucketName) ||
    new URL(config.publicUrl).protocol !== "https:"
  )
    throw new CatalogueStorageError("configuration", "INVALID_CONFIGURATION");
  const client: Pick<S3Client, "send"> & Partial<Pick<S3Client, "destroy">> =
    clientOverride ??
    createR2Client(config, {
      maxAttempts: 1,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      requestHandler: {
        connectionTimeout: 3_000,
        httpsAgent: { maxSockets: 2 },
      },
    });
  const { bucketName: bucket, publicUrl } = config;

  function getPublicUrl(key: string): string {
    assertCatalogueKey(key, "configuration");
    return buildPublicObjectUrl(publicUrl, key);
  }

  async function inspectObject(key: string, signal?: AbortSignal) {
    assertCatalogueKey(key, "verify");
    return request("verify", signal, async (abortSignal) => {
      try {
        const head = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: key }),
          { abortSignal },
        );
        return {
          byteSize: head.ContentLength,
          mimeType: head.ContentType,
          cacheControl: head.CacheControl,
          contentHash: head.Metadata?.["sha256"],
        };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    });
  }

  async function readObject(
    key: string,
    byteSize: number,
    signal?: AbortSignal,
  ): Promise<Buffer> {
    assertCatalogueKey(key, "verify");
    if (!Number.isSafeInteger(byteSize) || byteSize <= 0)
      throw new CatalogueStorageError("verify", "INVALID_IMAGE_PAYLOAD");
    return request("verify", signal, async (abortSignal) => {
      const { Body } = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
        { abortSignal },
      );
      if (!(Body instanceof Readable))
        throw new CatalogueStorageError("verify", "VERIFY_FAILED");
      const chunks: Buffer[] = [];
      let received = 0;
      try {
        addAbortSignal(abortSignal, Body);
        for await (const chunk of Body as AsyncIterable<Uint8Array>) {
          received += chunk.byteLength;
          if (received > byteSize)
            throw new CatalogueStorageError("verify", "CONTENT_CONFLICT");
          chunks.push(Buffer.from(chunk));
        }
      } finally {
        Body.destroy();
      }
      if (received !== byteSize)
        throw new CatalogueStorageError("verify", "VERIFY_FAILED", true);
      return Buffer.concat(chunks, received);
    });
  }

  async function verifyObject(
    expected: ExpectedObject,
    verifyBytes: boolean,
    signal?: AbortSignal,
  ) {
    const head = await inspectObject(expected.key, signal);
    if (!head) return false;
    if (
      head.byteSize !== expected.byteSize ||
      head.mimeType !== expected.mimeType ||
      head.contentHash !== expected.contentHash ||
      head.cacheControl !== cacheControl
    )
      throw new CatalogueStorageError(
        "verify",
        verifyBytes ? "CONTENT_CONFLICT" : "VERIFY_FAILED",
      );
    if (verifyBytes) {
      const body = await readObject(expected.key, expected.byteSize, signal);
      if (
        createHash("sha256").update(body).digest("hex") !== expected.contentHash
      )
        throw new CatalogueStorageError("verify", "CONTENT_CONFLICT");
    }
    return true;
  }

  async function uploadObject(
    input: UploadInput,
    signal?: AbortSignal,
  ): Promise<CatalogueUploadReceipt> {
    const started = performance.now();
    assertCatalogueKey(input.key, "upload");
    if (
      input.bytes.byteLength === 0 ||
      input.byteSize !== input.bytes.byteLength ||
      input.mimeType !== "image/webp" ||
      createHash("sha256").update(input.bytes).digest("hex") !==
        input.contentHash
    )
      throw new CatalogueStorageError("upload", "INVALID_IMAGE_PAYLOAD");
    const commandInput = {
      Bucket: bucket,
      Key: input.key,
      Body: input.bytes,
      ContentLength: input.byteSize,
      ContentType: input.mimeType,
      CacheControl: cacheControl,
      Metadata: { sha256: input.contentHash },
      ContentMD5: createHash("md5").update(input.bytes).digest("base64"),
      IfNoneMatch: "*",
    } as const;

    async function uploadOrRecover() {
      try {
        await request("upload", signal, (abortSignal) =>
          client.send(new PutObjectCommand(commandInput), { abortSignal }),
        );
      } catch (error) {
        if (!(error instanceof CatalogueStorageError)) throw error;
        const conditionalConflict =
          error.status === 409 || error.status === 412;
        if (!error.retryable && !conditionalConflict) throw error;
        if (await verifyObject(input, true, signal))
          return {
            disposition: "reused",
            verification: "DOWNLOADED_SHA256",
          } as const;
        if (conditionalConflict)
          throw new CatalogueStorageError(
            "verify",
            "VERIFY_FAILED",
            true,
            error.status,
          );
        throw error;
      }
      if (!(await verifyObject(input, false, signal)))
        throw new CatalogueStorageError("verify", "VERIFY_FAILED", true);
      return { disposition: "created", verification: "HEAD_METADATA" } as const;
    }

    for (let attempts = 1; ; attempts++) {
      try {
        const result = await uploadOrRecover();
        return {
          ...result,
          objectKey: input.key,
          publicUrl: getPublicUrl(input.key),
          attempts,
          durationMs: performance.now() - started,
        };
      } catch (error) {
        if (!(error instanceof CatalogueStorageError)) throw error;
        error.attempts = attempts;
        if (!error.retryable || attempts >= maxAttempts) throw error;
        try {
          await delay(150, undefined, { signal });
        } catch {
          const cancelled = new CatalogueStorageError("upload", "CANCELLED");
          cancelled.attempts = attempts;
          throw cancelled;
        }
      }
    }
  }

  async function deleteObject(
    key: string,
    signal?: AbortSignal,
  ): Promise<void> {
    assertCatalogueKey(key, "delete");
    return request("delete", signal, async (abortSignal) => {
      try {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: key }),
          { abortSignal },
        );
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    });
  }

  return {
    uploadObject,
    inspectObject,
    readObject,
    deleteObject,
    getPublicUrl,
    close() {
      if (!clientOverride) client.destroy?.();
    },
  };
}

export type CatalogueR2Storage = ReturnType<typeof createCatalogueR2Storage>;
let storage: CatalogueR2Storage | undefined;

export function getCatalogueR2Storage(): CatalogueR2Storage {
  return (storage ??= createCatalogueR2Storage());
}

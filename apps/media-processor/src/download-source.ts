import { Resolver } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import {
  catalogueImageProvider,
  isCatalogueImageHostname,
  type CatalogueImageHostname,
} from "@townhawll/integrations/media-source";
import { createLogger } from "@townhawll/observability/logger";

import { isPublicImageAddress } from "./public-address.js";
import { maxSourceBytes } from "./contracts.js";

const downloadTimeoutMs = 15_000;
const connectionTimeoutMs = 5_000;
const maxRedirects = 3;
const maxAttempts = 2;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);
const transientErrors = new Set([
  "EAI_AGAIN",
  "ETIMEOUT",
  "ETIMEDOUT",
  "ESERVFAIL",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ERR_STREAM_PREMATURE_CLOSE",
]);

export type DownloadSourceInput = Readonly<{
  sourceUrl: string;
  signal?: AbortSignal;
}>;

type DownloadFailureCode =
  | "INVALID_SOURCE_URL"
  | "UNAPPROVED_PROVIDER"
  | "BLOCKED_DESTINATION"
  | "DNS_FAILED"
  | "DOWNLOAD_TIMEOUT"
  | "DOWNLOAD_CANCELLED"
  | "DOWNLOAD_TOO_LARGE"
  | "HTTP_FAILURE"
  | "UNSAFE_REDIRECT"
  | "REDIRECT_LOOP"
  | "REDIRECT_LIMIT"
  | "INTERRUPTED_DOWNLOAD"
  | "EMPTY_RESPONSE"
  | "UNSUPPORTED_ENCODING"
  | "NETWORK_FAILURE";

export type DownloadFailure = Readonly<{
  stage: "download";
  code: DownloadFailureCode;
  retryable: boolean;
  status?: number;
  retryAfterMs?: number;
}>;

type DownloadMetadata = Readonly<{
  hostname?: CatalogueImageHostname;
  durationMs: number;
  attempts: number;
}>;

export type DownloadResult =
  | {
      ok: true;
      bytes: Buffer;
      download: DownloadMetadata & { byteSize: number };
    }
  | { ok: false; failure: DownloadFailure; download: DownloadMetadata };

class DownloadError extends Error {
  readonly failure: DownloadFailure;

  constructor(
    code: DownloadFailureCode,
    retryable = false,
    details?: Pick<DownloadFailure, "status" | "retryAfterMs">,
  ) {
    super(code);
    this.failure = { stage: "download", code, retryable, ...details };
  }
}

function errorCode(error: unknown) {
  return error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function validateUrl(value: string, base?: URL): URL {
  let url: URL;
  try {
    if (!base && !/^https:\/\//i.test(value)) throw new Error();
    url = new URL(value, base);
  } catch {
    throw new DownloadError(base ? "UNSAFE_REDIRECT" : "INVALID_SOURCE_URL");
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    throw new DownloadError(base ? "UNSAFE_REDIRECT" : "INVALID_SOURCE_URL");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (
    isIP(hostname) ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost")
  )
    throw new DownloadError("BLOCKED_DESTINATION");
  if (!isCatalogueImageHostname(url.hostname))
    throw new DownloadError(base ? "UNSAFE_REDIRECT" : "UNAPPROVED_PROVIDER");
  if (!catalogueImageProvider(url))
    throw new DownloadError(base ? "UNSAFE_REDIRECT" : "INVALID_SOURCE_URL");
  url.hash = "";
  return url;
}

async function resolveImageAddresses(
  hostname: string,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  const resolver = new Resolver({ timeout: connectionTimeoutMs, tries: 1 });
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  const optionalFamily = (error: unknown): string[] => {
    if (["ENODATA", "ENOTFOUND"].includes(errorCode(error) ?? "")) return [];
    throw error;
  };
  try {
    const [ipv4, ipv6] = await Promise.all([
      resolver.resolve4(hostname).catch(optionalFamily),
      resolver.resolve6(hostname).catch(optionalFamily),
    ]);
    signal.throwIfAborted();
    const addresses = [...ipv4, ...ipv6];
    if (!addresses.length) throw new DownloadError("DNS_FAILED");
    if (!addresses.every(isPublicImageAddress))
      throw new DownloadError("BLOCKED_DESTINATION");
    return addresses;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DownloadError) throw error;
    const code = errorCode(error) ?? "";
    if (code === "ETIMEOUT" || code === "ETIMEDOUT")
      throw new DownloadError("DOWNLOAD_TIMEOUT", true);
    throw new DownloadError("DNS_FAILED", transientErrors.has(code));
  } finally {
    signal.removeEventListener("abort", cancel);
    resolver.cancel();
  }
}

async function openResponse(
  url: URL,
  signal: AbortSignal,
  attempt: number,
): Promise<IncomingMessage> {
  const connectionDeadline = new AbortController();
  const timer = setTimeout(
    () => connectionDeadline.abort(),
    connectionTimeoutMs,
  );
  const connectionSignal = AbortSignal.any([signal, connectionDeadline.signal]);
  try {
    const addresses = await resolveImageAddresses(
      url.hostname,
      connectionSignal,
    );
    const address = addresses[(attempt - 1) % addresses.length]!;
    connectionSignal.throwIfAborted();
    return await new Promise<IncomingMessage>((resolve, reject) => {
      // The socket uses this literal address. SNI, certificate validation and
      // the HTTP Host header still use the approved provider hostname.
      const request = https.request(
        {
          hostname: address,
          family: isIP(address),
          port: 443,
          servername: url.hostname,
          rejectUnauthorized: true,
          agent: false,
          signal: connectionSignal,
          method: "GET",
          path: url.pathname + url.search,
          headers: { Host: url.hostname, "Accept-Encoding": "identity" },
        },
        resolve,
      );
      request.once("error", reject);
      request.end();
    });
  } catch (error) {
    if (connectionDeadline.signal.aborted && !signal.aborted)
      throw new DownloadError("DOWNLOAD_TIMEOUT", true);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function retryAfterMs(value: string | undefined) {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

async function readImageResponse(response: IncomingMessage): Promise<Buffer> {
  const encoding = response.headers["content-encoding"];
  if (encoding && encoding.toLowerCase() !== "identity")
    throw new DownloadError("UNSUPPORTED_ENCODING");
  const declaredLength = response.headers["content-length"];
  const expected =
    declaredLength === undefined ? undefined : Number(declaredLength);
  if (expected !== undefined && expected > maxSourceBytes)
    throw new DownloadError("DOWNLOAD_TOO_LARGE");
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.byteLength;
      if (size > maxSourceBytes) throw new DownloadError("DOWNLOAD_TOO_LARGE");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof DownloadError) throw error;
    throw new DownloadError("INTERRUPTED_DOWNLOAD", true);
  }
  if (!response.complete || (expected !== undefined && expected !== size))
    throw new DownloadError("INTERRUPTED_DOWNLOAD", true);
  if (size === 0) throw new DownloadError("EMPTY_RESPONSE");
  return Buffer.concat(chunks, size);
}

async function downloadAttempt(
  initial: URL,
  signal: AbortSignal,
  attempt: number,
): Promise<Buffer> {
  const seen = new Set([initial.href]);
  let url = initial;
  for (let redirects = 0; ; redirects++) {
    const response = await openResponse(url, signal, attempt);
    try {
      const { statusCode: status, headers } = response;
      if (status === 200) return await readImageResponse(response);
      if (status && redirectStatuses.has(status)) {
        if (!headers.location) throw new DownloadError("UNSAFE_REDIRECT");
        const next = validateUrl(headers.location, url);
        if (seen.has(next.href)) throw new DownloadError("REDIRECT_LOOP");
        if (redirects >= maxRedirects)
          throw new DownloadError("REDIRECT_LIMIT");
        seen.add(next.href);
        url = next;
      } else {
        const retryAfter = retryAfterMs(headers["retry-after"]);
        throw new DownloadError(
          "HTTP_FAILURE",
          retryableStatuses.has(status ?? 0),
          {
            ...(status !== undefined ? { status } : {}),
            ...(retryAfter !== undefined ? { retryAfterMs: retryAfter } : {}),
          },
        );
      }
    } finally {
      response.destroy();
    }
  }
}

function failureFrom(
  error: unknown,
  inputSignal: AbortSignal | undefined,
  deadline: AbortSignal,
) {
  if (inputSignal?.aborted)
    return new DownloadError("DOWNLOAD_CANCELLED").failure;
  if (deadline.aborted)
    return new DownloadError("DOWNLOAD_TIMEOUT", true).failure;
  if (error instanceof DownloadError) return error.failure;
  return new DownloadError(
    "NETWORK_FAILURE",
    transientErrors.has(errorCode(error) ?? ""),
  ).failure;
}

let logger: ReturnType<typeof createLogger> | undefined;

export async function downloadSourceImage(
  input: DownloadSourceInput,
): Promise<DownloadResult> {
  logger ??= createLogger("media-processor", process.stderr);
  const started = performance.now();
  const deadlineController = new AbortController();
  const timer = setTimeout(() => deadlineController.abort(), downloadTimeoutMs);
  const deadline = deadlineController.signal;
  const signal = input.signal
    ? AbortSignal.any([input.signal, deadline])
    : deadline;
  let attempts = 0;
  let hostname: CatalogueImageHostname | undefined;
  const metadata = () => ({
    ...(hostname ? { hostname } : {}),
    attempts,
    durationMs: performance.now() - started,
  });
  try {
    signal.throwIfAborted();
    const initial = validateUrl(input.sourceUrl);
    if (isCatalogueImageHostname(initial.hostname)) hostname = initial.hostname;
    for (;;) {
      attempts++;
      try {
        const bytes = await downloadAttempt(initial, signal, attempts);
        signal.throwIfAborted();
        const download = { ...metadata(), byteSize: bytes.byteLength };
        logger.info(
          { event: "media.download.completed", ...download },
          "Source image downloaded",
        );
        return { ok: true, bytes, download };
      } catch (error) {
        const failure = failureFrom(error, input.signal, deadline);
        const wait = Math.max(
          failure.retryAfterMs ?? 0,
          200 + Math.floor(Math.random() * 200),
        );
        if (
          !failure.retryable ||
          attempts >= maxAttempts ||
          signal.aborted ||
          wait > 1000 ||
          wait >= downloadTimeoutMs - (performance.now() - started)
        )
          throw error;
        logger.info(
          { event: "media.download.retry", ...metadata(), ...failure },
          "Retrying source image download",
        );
        await delay(wait, undefined, { signal });
      }
    }
  } catch (error) {
    const failure = failureFrom(error, input.signal, deadline);
    const download = metadata();
    logger.warn(
      { event: "media.download.failed", ...download, ...failure },
      "Source image download failed",
    );
    return { ok: false, failure, download };
  } finally {
    clearTimeout(timer);
  }
}

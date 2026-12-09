import { EventEmitter } from "node:events";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { PassThrough, Readable } from "node:stream";

import sharp from "sharp";
import {
  catalogueObjectKey,
  CatalogueStorageError,
} from "@townhawll/storage/catalogue-r2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { maxSourceBytes } from "../src/contracts.js";
import { downloadSourceImage } from "../src/download-source.js";
import { processImageFromUrl } from "../src/process-source.js";
import { processImage } from "../src/processor.js";
import { isPublicImageAddress } from "../src/public-address.js";
import { processAndStoreImageFromUrl } from "../src/store-source.js";

const mocks = vi.hoisted(() => ({
  resolve4: vi.fn<(hostname: string) => Promise<string[]>>(),
  resolve6: vi.fn<(hostname: string) => Promise<string[]>>(),
  cancel: vi.fn<() => void>(),
  request:
    vi.fn<
      (
        options: RequestOptions,
        respond: (response: IncomingMessage) => void,
        fail: (failure: Error) => void,
      ) => void
    >(),
}));
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = mocks.resolve4;
    resolve6 = mocks.resolve6;
    cancel = mocks.cancel;
  },
}));
vi.mock("node:https", () => ({
  default: {
    request: (
      options: RequestOptions,
      respond: (response: IncomingMessage) => void,
    ) => {
      const request = new EventEmitter();
      return Object.assign(request, {
        end() {
          mocks.request(options, respond, (failure) =>
            request.emit("error", failure),
          );
        },
      });
    },
  },
}));

const sourceUrl = "https://image.tmdb.org/t/p/original/example.jpg?version=5";

function response(
  respond: (res: IncomingMessage) => void,
  {
    statusCode = 200,
    headers = {},
    body = [],
    complete = true,
  }: {
    statusCode?: number;
    headers?: IncomingHttpHeaders;
    body?: Buffer[];
    complete?: boolean;
  } = {},
) {
  const stream = Object.assign(Readable.from(body), {
    statusCode,
    headers,
    complete,
  });
  respond(stream as unknown as IncomingMessage);
  return stream;
}

function error(code: string) {
  return Object.assign(new Error("test network error"), { code });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolve4.mockResolvedValue(["104.16.1.2"]);
  mocks.resolve6.mockResolvedValue(["2606:4700::1234"]);
});
afterEach(() => vi.useRealTimers());

describe("source-to-storage integration", () => {
  it("returns verified optimized metadata and preserves partial results for retry", async () => {
    const bytes = await sharp({
      create: { width: 600, height: 900, channels: 3, background: "#37c" },
    })
      .png()
      .toBuffer();
    mocks.request.mockImplementation(
      (_options, respond) => void response(respond, { body: [bytes] }),
    );
    const input = {
      sourceUrl,
      profile: "poster",
      profileVersion: "v1",
      identity: {
        ownerType: "TITLE",
        ownerId: "title",
        mediaAssetId: "asset",
        mediaAssetVersionId: "version",
      },
    } as const;
    const uploadObject = vi.fn((variant: { key: string }) =>
      Promise.resolve({
        objectKey: variant.key,
        publicUrl: null,
        disposition: "created" as const,
        verification: "HEAD_METADATA" as const,
        attempts: 1,
        durationMs: 2,
      }),
    );
    const storageError = new CatalogueStorageError(
      "upload",
      "REQUEST_TIMEOUT",
      true,
    );
    storageError.attempts = 2;
    uploadObject
      .mockResolvedValueOnce({
        objectKey: catalogueObjectKey(input.identity, "CARD", "webp"),
        publicUrl: null,
        disposition: "created",
        verification: "HEAD_METADATA",
        attempts: 1,
        durationMs: 2,
      })
      .mockRejectedValueOnce(storageError);
    const partial = await processAndStoreImageFromUrl(input, { uploadObject });
    expect(partial).toMatchObject({
      ok: false,
      download: { hostname: "image.tmdb.org", byteSize: bytes.length },
      source: {
        width: 600,
        height: 900,
        byteSize: bytes.length,
        format: "png",
      },
      requiredVariantCount: 2,
      storedVariants: [
        {
          type: "CARD",
          width: 400,
          height: 600,
          profile: "poster",
          profileVersion: "v1",
          mimeType: "image/webp",
          attempts: 1,
        },
      ],
      failedVariants: [
        { variant: "MASTER", code: "REQUEST_TIMEOUT", attempts: 2 },
      ],
      failure: { code: "PARTIAL_UPLOAD", retryable: true },
    });
    if (!("storedVariants" in partial))
      throw new Error("Expected storage metadata");
    expect(partial.storedVariants[0]).not.toHaveProperty("bytes");
    expect(partial.storedVariants[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
    const cardPayload = uploadObject.mock.calls[0]?.[0] as
      { bytes?: Uint8Array } | undefined;
    expect(cardPayload?.bytes).toBeInstanceOf(Uint8Array);
    expect(uploadObject.mock.calls[0]?.[0].key).not.toBe(
      uploadObject.mock.calls[1]?.[0].key,
    );

    const retry = await processAndStoreImageFromUrl(input, { uploadObject });
    expect(retry).toMatchObject({
      ok: true,
      storedVariants: [
        { type: "CARD", objectKey: uploadObject.mock.calls[0]?.[0].key },
        { type: "MASTER", objectKey: uploadObject.mock.calls[1]?.[0].key },
      ],
    });
    expect(uploadObject.mock.calls[2]?.[0]).toEqual(
      uploadObject.mock.calls[0]?.[0],
    );
    expect(uploadObject.mock.calls[3]?.[0]).toEqual(
      uploadObject.mock.calls[1]?.[0],
    );
  });

  it("rejects a profile that cannot belong to the supplied media owner", async () => {
    const bytes = await sharp({
      create: { width: 40, height: 40, channels: 3, background: "#37c" },
    })
      .png()
      .toBuffer();
    mocks.request.mockImplementation(
      (_options, respond) => void response(respond, { body: [bytes] }),
    );
    const uploadObject = vi.fn();
    const result = await processAndStoreImageFromUrl(
      {
        sourceUrl,
        profile: "portrait",
        profileVersion: "v1",
        identity: {
          ownerType: "SEASON",
          ownerId: "season",
          mediaAssetId: "asset",
          mediaAssetVersionId: "version",
        },
      },
      { uploadObject },
    );
    expect(result).toMatchObject({
      ok: false,
      failure: { code: "INVALID_VARIANTS", retryable: false },
    });
    expect(uploadObject).not.toHaveBeenCalled();
  });
});

describe("provider URLs and DNS pinning", () => {
  it.each([
    ["image.tmdb.org", "/t/p/original/image.jpg"],
    ["images.igdb.com", "/igdb/image/upload/t_original/image.jpg"],
    ["shared.steamstatic.com", "/steam/apps/620/image.jpg"],
    ["cdn.akamai.steamstatic.com", "/steam/apps/620/image.jpg"],
    ["cdn.cloudflare.steamstatic.com", "/steam/apps/620/image.jpg"],
  ])(
    "preserves the path and query for %s and pins the transport",
    async (hostname, pathname) => {
      const bytes = Buffer.from("image payload");
      mocks.request.mockImplementation(
        (_options, respond) => void response(respond, { body: [bytes] }),
      );
      const url = `https://${hostname}${pathname}?t=42&tag=a%2Bb`;
      const result = await downloadSourceImage({ sourceUrl: url });
      expect(result).toMatchObject({
        ok: true,
        bytes,
        download: { hostname, attempts: 1, byteSize: bytes.length },
      });
      expect(mocks.resolve4.mock.calls).toEqual([[hostname]]);
      expect(mocks.resolve6.mock.calls).toEqual([[hostname]]);
      expect(mocks.request.mock.calls[0]?.[0]).toMatchObject({
        hostname: "104.16.1.2",
        port: 443,
        family: 4,
        servername: hostname,
        rejectUnauthorized: true,
        agent: false,
        headers: { Host: hostname, "Accept-Encoding": "identity" },
        path: pathname + "?t=42&tag=a%2Bb",
      });
    },
  );

  it("accepts an IPv6-only answer when IPv4 is absent", async () => {
    mocks.resolve4.mockRejectedValueOnce(error("ENODATA"));
    mocks.request.mockImplementation(
      (_options, respond) =>
        void response(respond, { body: [Buffer.from("image")] }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      ok: true,
    });
    expect(mocks.request.mock.calls[0]?.[0]).toMatchObject({
      hostname: "2606:4700::1234",
      family: 6,
    });
  });

  it.each([
    ["http://image.tmdb.org/t/p/image.png", "INVALID_SOURCE_URL"],
    ["file:///image.png", "INVALID_SOURCE_URL"],
    ["not a URL", "INVALID_SOURCE_URL"],
    [
      "https://user:password@image.tmdb.org/t/p/image.png",
      "INVALID_SOURCE_URL",
    ],
    ["https://image.tmdb.org:8443/t/p/image.png", "INVALID_SOURCE_URL"],
    ["https://image.tmdb.org/other/image.png", "INVALID_SOURCE_URL"],
    ["https://image.tmdb.org.example.com/t/p/image.png", "UNAPPROVED_PROVIDER"],
    ["https://localhost/t/p/image.png", "BLOCKED_DESTINATION"],
    ["https://127.0.0.1/t/p/image.png", "BLOCKED_DESTINATION"],
    ["https://[::1]/t/p/image.png", "BLOCKED_DESTINATION"],
  ])("rejects %s before DNS or HTTP", async (url, code) => {
    await expect(
      downloadSourceImage({ sourceUrl: url }),
    ).resolves.toMatchObject({
      ok: false,
      failure: { code, retryable: false },
      download: { attempts: 0 },
    });
    expect(mocks.resolve4).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.2",
    "168.63.129.16",
    "169.254.169.254",
    "172.16.1.1",
    "192.168.1.1",
    "192.0.2.11",
    "198.18.0.1",
    "198.51.100.4",
    "203.0.113.45",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "64:ff9b::a00:1",
    "2001:db8::8",
    "2002::1",
    "3fff::1234",
    "fc00::1",
    "fe80::1%1",
    "ff02::1",
    "malformed",
  ])("blocks special-purpose address %s", (address) => {
    expect(isPublicImageAddress(address)).toBe(false);
  });

  it.each(["127.0.0.1", "fd00::41"])(
    "rejects the entire DNS answer when it contains %s",
    async (blocked) => {
      mocks.resolve6.mockResolvedValueOnce(["2606:4700::1234", blocked]);
      await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
        ok: false,
        failure: { code: "BLOCKED_DESTINATION", retryable: false },
        download: { attempts: 1 },
      });
      expect(mocks.request).not.toHaveBeenCalled();
    },
  );

  it("validates relative redirects again and refuses a rebound DNS address", async () => {
    mocks.resolve4
      .mockResolvedValueOnce(["104.16.1.2"])
      .mockResolvedValueOnce(["127.0.0.1"]);
    mocks.request.mockImplementationOnce(
      (_options, respond) =>
        void response(respond, {
          statusCode: 302,
          headers: { location: "next.png?version=6" },
        }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      ok: false,
      failure: { code: "BLOCKED_DESTINATION", retryable: false },
    });
    expect(mocks.resolve4).toHaveBeenCalledTimes(2);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("follows an approved redirect and disposes of its unused body", async () => {
    let redirectBody: Readable | undefined;
    mocks.request
      .mockImplementationOnce((_options, respond) => {
        redirectBody = response(respond, {
          statusCode: 307,
          headers: {
            location:
              "https://images.igdb.com/igdb/image/upload/t_original/next.jpg?size=3",
          },
        });
      })
      .mockImplementationOnce(
        (_options, respond) =>
          void response(respond, { body: [Buffer.from("image")] }),
      );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      ok: true,
    });
    expect(redirectBody?.destroyed).toBe(true);
    expect(mocks.resolve4.mock.calls).toEqual([
      ["image.tmdb.org"],
      ["images.igdb.com"],
    ]);
    expect(mocks.request.mock.calls[1]?.[0].path).toBe(
      "/igdb/image/upload/t_original/next.jpg?size=3",
    );
  });

  it.each([
    "http://image.tmdb.org/t/p/other.png",
    "//example.com/t/p/other.png",
    "https://user@image.tmdb.org/t/p/other.png",
    "https://image.tmdb.org/other.png",
  ])("refuses an unsafe redirect to %s", async (location) => {
    mocks.request.mockImplementationOnce(
      (_opts, respond) =>
        void response(respond, { statusCode: 302, headers: { location } }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      ok: false,
      failure: { code: "UNSAFE_REDIRECT", retryable: false },
    });
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("stops redirect loops and long chains", async () => {
    mocks.request.mockImplementationOnce(
      (_opts, respond) =>
        void response(respond, {
          statusCode: 302,
          headers: { location: sourceUrl + "#same-resource" },
        }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "REDIRECT_LOOP" },
    });
    let hop = 0;
    mocks.request.mockClear().mockImplementation(
      (_opts, respond) =>
        void response(respond, {
          statusCode: 302,
          headers: { location: `/t/p/step-${++hop}.png` },
        }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "REDIRECT_LIMIT", retryable: false },
    });
    expect(mocks.request).toHaveBeenCalledTimes(4);
  });
});

describe("budgets, cancellation and failure classification", () => {
  it.each([
    { headers: { "content-length": String(maxSourceBytes + 1) }, body: [] },
    { headers: {}, body: [Buffer.alloc(maxSourceBytes), Buffer.of(1)] },
    {
      headers: { "content-length": "1" },
      body: [Buffer.alloc(maxSourceBytes), Buffer.of(1)],
    },
  ])("limits declared and streamed source bytes", async ({ headers, body }) => {
    let stream: Readable | undefined;
    mocks.request.mockImplementationOnce((_opts, respond) => {
      stream = response(respond, { headers, body });
    });
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "DOWNLOAD_TOO_LARGE", retryable: false },
    });
    expect(stream?.destroyed).toBe(true);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { code: "EMPTY_RESPONSE", statusCode: 200, headers: {} },
    {
      code: "UNSUPPORTED_ENCODING",
      statusCode: 200,
      headers: { "content-encoding": "gzip" },
    },
    { code: "HTTP_FAILURE", statusCode: 404, headers: {} },
    { code: "HTTP_FAILURE", statusCode: 206, headers: {} },
  ])(
    "does not retry permanent response failure $code / $statusCode",
    async ({ code, statusCode, headers }) => {
      mocks.request.mockImplementation(
        (_opts, respond) => void response(respond, { statusCode, headers }),
      );
      await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
        failure: { code, retryable: false },
        download: { attempts: 1 },
      });
      expect(mocks.request).toHaveBeenCalledTimes(1);
    },
  );

  it("cancels a reading response and reports a nonretryable failure", async () => {
    const controller = new AbortController();
    const stream = new PassThrough();
    mocks.request.mockImplementationOnce((options, respond) => {
      options.signal?.addEventListener("abort", () => stream.destroy());
      respond(
        Object.assign(stream, {
          statusCode: 200,
          headers: {},
          complete: false,
        }) as unknown as IncomingMessage,
      );
      controller.abort();
    });
    await expect(
      downloadSourceImage({ sourceUrl, signal: controller.signal }),
    ).resolves.toMatchObject({
      failure: { code: "DOWNLOAD_CANCELLED", retryable: false },
    });
    expect(stream.destroyed).toBe(true);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("times out a stalled body and destroys the stream within the total deadline", async () => {
    vi.useFakeTimers();
    const stream = new PassThrough();
    mocks.request.mockImplementationOnce((options, respond) => {
      options.signal?.addEventListener("abort", () => stream.destroy());
      respond(
        Object.assign(stream, {
          statusCode: 200,
          headers: {},
          complete: false,
        }) as unknown as IncomingMessage,
      );
    });
    const task = downloadSourceImage({ sourceUrl });
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(task).resolves.toMatchObject({
      failure: { code: "DOWNLOAD_TIMEOUT", retryable: true },
      download: { attempts: 1 },
    });
    expect(stream.destroyed).toBe(true);
  });

  it("cancels a DNS lookup at the connection deadline", async () => {
    vi.useFakeTimers();
    let resolveDns: ((value: string[]) => void) | undefined;
    mocks.resolve4.mockImplementation(
      () =>
        new Promise<string[]>((resolve) => {
          resolveDns = resolve;
        }),
    );
    mocks.cancel.mockImplementation(() => resolveDns?.([]));
    const task = downloadSourceImage({ sourceUrl });
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.cancel).toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(task).resolves.toMatchObject({
      failure: { code: "DOWNLOAD_TIMEOUT", retryable: true },
    });
  });

  it("retries a transient socket failure with a freshly validated address", async () => {
    mocks.resolve4
      .mockResolvedValueOnce(["104.16.1.2"])
      .mockResolvedValueOnce(["104.16.1.3"]);
    mocks.resolve6.mockResolvedValue([]);
    mocks.request
      .mockImplementationOnce((_options, _respond, fail) =>
        fail(error("ECONNRESET")),
      )
      .mockImplementationOnce(
        (_options, respond) => void response(respond, { body: [Buffer.of(1)] }),
      );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      ok: true,
      download: { attempts: 2 },
    });
    expect(mocks.request.mock.calls[1]?.[0].hostname).toBe("104.16.1.3");
  });

  it("does not retry a TLS certificate rejection", async () => {
    mocks.request.mockImplementation((_options, _respond, fail) =>
      fail(error("ERR_TLS_CERT_ALTNAME_INVALID")),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "NETWORK_FAILURE", retryable: false },
      download: { attempts: 1 },
    });
  });

  it("retries an interrupted transfer and pinpoints it if the retry also fails", async () => {
    mocks.request.mockImplementation(
      (_opts, respond) =>
        void response(respond, {
          body: [Buffer.from("short")],
          headers: { "content-length": "99" },
          complete: false,
        }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "INTERRUPTED_DOWNLOAD", retryable: true },
      download: { attempts: 2 },
    });
  });

  it("re-resolves a transient failure and retries an eligible HTTP response once", async () => {
    mocks.resolve4.mockRejectedValueOnce(error("ESERVFAIL"));
    mocks.request.mockImplementation((_opts, respond) => {
      void response(respond, { statusCode: 503 });
    });
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: { code: "HTTP_FAILURE", retryable: true, status: 503 },
      download: { attempts: 2 },
    });
    expect(mocks.resolve4).toHaveBeenCalledTimes(2);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("honors Retry-After by deferring delays outside the inline retry budget", async () => {
    mocks.request.mockImplementation(
      (_opts, respond) =>
        void response(respond, {
          statusCode: 429,
          headers: { "retry-after": "12" },
        }),
    );
    await expect(downloadSourceImage({ sourceUrl })).resolves.toMatchObject({
      failure: {
        code: "HTTP_FAILURE",
        status: 429,
        retryable: true,
        retryAfterMs: 12_000,
      },
      download: { attempts: 1 },
    });
  });
});

describe("remote source processing", () => {
  const profile = { profile: "poster", profileVersion: "v1" } as const;

  it("uses the same decode and produces byte-identical variants for a mislabelled response", async () => {
    const bytes = await sharp({
      create: { width: 24, height: 16, channels: 4, background: "#f29a1299" },
    })
      .png()
      .toBuffer();
    mocks.request.mockImplementationOnce(
      (_opts, respond) =>
        void response(respond, {
          headers: { "content-type": "text/html" },
          body: [bytes],
        }),
    );
    const remote = await processImageFromUrl({ ...profile, sourceUrl });
    const local = await processImage({ ...profile, bytes });
    expect(remote.ok && local.ok).toBe(true);
    if (remote.ok && local.ok) {
      expect(remote.variants).toEqual(local.variants);
      expect(remote.source).toEqual(local.source);
      expect(remote.download.byteSize).toBe(bytes.length);
    }
  });

  it.each(["<!doctype html><h1>error</h1>", '{"error":"not an image"}'])(
    "rejects falsely labelled non-image payload %s without retry",
    async (body) => {
      mocks.request.mockImplementationOnce(
        (_opts, respond) =>
          void response(respond, {
            headers: { "content-type": "image/png" },
            body: [Buffer.from(body)],
          }),
      );
      await expect(
        processImageFromUrl({ ...profile, sourceUrl }),
      ).resolves.toMatchObject({
        ok: false,
        failure: {
          stage: "inspect",
          code: "UNSUPPORTED_FORMAT",
          retryable: false,
        },
      });
      expect(mocks.request).toHaveBeenCalledTimes(1);
    },
  );

  it("preserves Sharp validation for a corrupt image in a complete HTTP response", async () => {
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    mocks.request.mockImplementationOnce(
      (_opts, respond) => void response(respond, { body: [pngSignature] }),
    );
    await expect(
      processImageFromUrl({ ...profile, sourceUrl }),
    ).resolves.toMatchObject({
      ok: false,
      failure: { stage: "inspect", code: "INVALID_IMAGE", retryable: false },
    });
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });
});

import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";

import { loadMediaProcessorEnvironment } from "@townhawll/config/server-env";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MediaExecutionServices } from "../src/execute-catalogue-media.js";
import {
  createMediaHttpServer,
  type MediaExecutionResponse,
} from "../src/http-server.js";

const secret = "isolated-http-test-secret-00000000000";
const operationId = randomUUID();
const processPath = "/internal/media/process";
const processOperation = { operationId };
const cleanupPath = "/internal/media/cleanup";
const reconcilePath = "/internal/media/reconcile";
const reconcileInterruptedPath = "/internal/media/reconcile-interrupted";
const closeServers: (() => Promise<boolean>)[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const prepared = {
  ok: true,
  reused: false,
  operationId,
  ownerType: "TITLE",
  ownerId: "title",
  purpose: "POSTER",
  profile: "poster",
  profileVersion: "v1",
  durationMs: 1,
  mediaAssetId: "poster",
  mediaAssetVersionId: operationId,
  versionStatus: "READY",
  sourceByteSize: 1,
  totalOutputByteSize: 1,
  variants: [],
} as const satisfies Omit<
  Extract<Awaited<ReturnType<MediaExecutionServices["process"]>>, { ok: true }>,
  "variants"
> & { variants: [] };

afterEach(async () => {
  await Promise.all(closeServers.splice(0).map((close) => close()));
});

async function start(
  executionTimeoutMs?: number,
  mediaEnabled?: Parameters<typeof createMediaHttpServer>[0]["mediaEnabled"],
  covers?: Parameters<typeof createMediaHttpServer>[0]["covers"],
) {
  const services = {
    reconcileInterrupted:
      vi.fn<MediaExecutionServices["reconcileInterrupted"]>(),
    history: vi.fn<MediaExecutionServices["history"]>(),
    inactiveArtwork: vi.fn<MediaExecutionServices["inactiveArtwork"]>(),
    cleanupArtwork: vi.fn<MediaExecutionServices["cleanupArtwork"]>(),
    rollback: vi.fn<MediaExecutionServices["rollback"]>(),
    process: vi
      .fn<MediaExecutionServices["process"]>()
      .mockResolvedValue({ ...prepared, variants: [] }),
    cleanup: vi
      .fn<MediaExecutionServices["cleanup"]>()
      .mockImplementation((options) =>
        Promise.resolve({
          dryRun: options.dryRun ?? false,
          cancelled: false,
          discovered: 1,
          processed: 1,
          nextCursor: null,
          cleaned: 0,
          skipped: 0,
          retryableFailures: 0,
          permanentFailures: 0,
          partial: 0,
          deletedObjects: 0,
          absentObjects: 0,
          durationMs: 1,
          results: [],
        }),
      ),
    reconcile: vi
      .fn<MediaExecutionServices["reconcile"]>()
      .mockImplementation((target) =>
        Promise.resolve({
          ok: true,
          outcome: "HEALTHY",
          durationMs: 1,
          ...target,
        }),
      ),
  };
  const { server, close } = createMediaHttpServer({
    services,
    secret,
    ...(mediaEnabled && { mediaEnabled }),
    ...(covers && { covers }),
    ...(executionTimeoutMs !== undefined && { executionTimeoutMs }),
  });
  closeServers.push(() => close(50, 50));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener.");
  const origin = `http://127.0.0.1:${address.port}`;
  async function send(
    path: string,
    body: string,
    authorization: string | null = `Bearer ${secret}`,
    signal?: AbortSignal,
  ) {
    const response = await fetch(origin + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": "worker-01",
        ...(authorization && { authorization }),
      },
      body,
      ...(signal && { signal }),
    });
    return {
      status: response.status,
      json: (await response.json()) as MediaExecutionResponse,
      headers: response.headers,
    };
  }
  return { services, send, origin, close };
}

describe("media processor execution HTTP", () => {
  it("keeps the scoped artwork endpoint authenticated and separate from global maintenance", async () => {
    const { send, services } = await start();
    const scoped = "/internal/media/cleanup-artwork";
    services.cleanupArtwork.mockResolvedValue({
      ok: true,
      outcome: "CLEANED",
      mediaAssetId: "poster",
      mediaAssetVersionId: operationId,
      durationMs: 1,
      objects: [],
    });
    services.inactiveArtwork.mockResolvedValue([]);
    const target = {
      titleId: "title",
      mediaAssetId: "poster",
      mediaAssetVersionId: operationId,
    };
    expect((await send(scoped, JSON.stringify(target), null)).status).toBe(401);
    expect(
      (await send(scoped, JSON.stringify({ ...target, key: "forged.webp" })))
        .status,
    ).toBe(400);
    expect(services.cleanupArtwork).not.toHaveBeenCalled();
    expect(
      await send(
        "/internal/media/inactive-artwork",
        JSON.stringify({ titleId: "title" }),
      ),
    ).toMatchObject({
      status: 200,
      json: { inactiveArtwork: { versions: [] } },
    });
    expect(await send(scoped, JSON.stringify(target))).toMatchObject({
      status: 200,
      json: { outcome: "CLEANED" },
    });
    expect(services.cleanupArtwork.mock.calls[0]?.[0]).toEqual(target);
    expect(services.cleanup).not.toHaveBeenCalled();
  });

  it("delivers authenticated cover jobs through the existing process endpoint", async () => {
    const covers = {
      process: vi.fn(() =>
        Promise.resolve({
          ok: true,
          outcome: "ACTIVATED",
          retryable: false,
        } as const),
      ),
      cleanup: vi.fn(() => Promise.resolve()),
    };
    const { send, services } = await start(undefined, undefined, covers);
    const body = JSON.stringify({ kind: "COVER", operationId });
    expect((await send(processPath, body, null)).status).toBe(401);
    expect(covers.process).not.toHaveBeenCalled();
    expect(await send(processPath, body)).toMatchObject({
      status: 200,
      json: { ok: true, outcome: "ACTIVATED", operationId },
    });
    expect(covers.process).toHaveBeenCalledExactlyOnceWith(
      operationId,
      expect.any(AbortSignal),
    );
    expect(services.process).not.toHaveBeenCalled();
  });

  it("checks the local pause after authentication and before delegated work", async () => {
    const mediaEnabled = vi.fn(() => Promise.resolve(false));
    const { send, services } = await start(undefined, mediaEnabled);
    expect((await send(processPath, "{}", null)).status).toBe(401);
    expect(mediaEnabled).not.toHaveBeenCalled();
    expect(await send(processPath, "{}")).toMatchObject({
      status: 503,
      json: { code: "PROCESSING_PAUSED", retryable: true },
    });
    expect(await send(cleanupPath, "{}")).toMatchObject({
      status: 503,
      json: { code: "MAINTENANCE_PAUSED", retryable: true },
    });
    expect(mediaEnabled.mock.calls).toEqual([["PROCESSING"], ["MAINTENANCE"]]);
    expect(services.process).not.toHaveBeenCalled();
    expect(services.cleanup).not.toHaveBeenCalled();
  });
  it("requires dedicated valid configuration and supports platform PORT", () => {
    expect(() => loadMediaProcessorEnvironment({})).toThrow(
      "MEDIA_PROCESSOR_INVOCATION_SECRET",
    );
    expect(() =>
      loadMediaProcessorEnvironment({
        MEDIA_PROCESSOR_INVOCATION_SECRET: secret,
        PORT: "65536",
      }),
    ).toThrow("PORT");
    expect(
      loadMediaProcessorEnvironment({
        MEDIA_PROCESSOR_INVOCATION_SECRET: secret,
        PORT: "9000",
        MEDIA_PROCESSOR_HOST: "127.0.0.1",
      }),
    ).toMatchObject({ PORT: 9000, MEDIA_PROCESSOR_HOST: "127.0.0.1" });
  });

  it("responds to health without touching services and requires a Bearer credential for every POST", async () => {
    const { services, send, origin } = await start();
    expect((await fetch(origin + "/health")).status).toBe(200);
    for (const path of [
      processPath,
      cleanupPath,
      reconcilePath,
      reconcileInterruptedPath,
    ]) {
      for (const auth of [
        null,
        "Basic abc",
        `Bearer ${"x".repeat(secret.length)}`,
      ])
        expect(await send(path, "{}", auth)).toMatchObject({
          status: 401,
          json: { code: "UNAUTHORIZED", retryable: false },
        });
    }
    expect(services.process).not.toHaveBeenCalled();
    expect(services.cleanup).not.toHaveBeenCalled();
    expect(services.reconcile).not.toHaveBeenCalled();
    expect(services.reconcileInterrupted).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON, unsupported fields, invalid IDs and large fixed or streamed bodies", async () => {
    const { services, send, origin } = await start();
    expect(await send(processPath, "{")).toMatchObject({
      status: 400,
      json: { code: "INVALID_JSON" },
    });
    for (const input of [
      { operationId: "../invalid" },
      { operationId, sourceUrl: "https://example.org", activate: true },
      [],
    ])
      expect(await send(processPath, JSON.stringify(input))).toMatchObject({
        status: 400,
        json: { code: "INVALID_REQUEST" },
      });
    expect(await send(processPath, " ".repeat(4097))).toMatchObject({
      status: 413,
    });
    const chunkedStatus = await new Promise<number | undefined>(
      (resolve, reject) => {
        const outgoing = request(
          origin + processPath,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${secret}`,
              "content-type": "application/json",
            },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        );
        outgoing.once("error", reject);
        outgoing.write(" ".repeat(4096));
        outgoing.end(" ");
      },
    );
    expect(chunkedStatus).toBe(413);
    const unsupported = await fetch(origin + processPath, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      body: "{}",
    });
    expect(unsupported.status).toBe(415);
    await unsupported.text();
    expect(services.process).not.toHaveBeenCalled();
  });

  it("returns durable success and completion replay without exposing execution internals", async () => {
    const { services, send } = await start();
    const first = await send(processPath, JSON.stringify(processOperation));
    expect(first.headers.get("x-request-id")).toBe("worker-01");
    expect(first.json).toEqual({
      ok: true,
      outcome: "PREPARED",
      operationId,
      retryable: false,
      mediaAssetId: "poster",
      mediaAssetVersionId: operationId,
      requestId: "worker-01",
    });
    expect(services.process).toHaveBeenCalledWith(
      operationId,
      expect.any(AbortSignal),
    );
    services.process.mockResolvedValueOnce({
      ...prepared,
      variants: [],
      reused: true,
    });
    expect(
      await send(processPath, JSON.stringify(processOperation)),
    ).toMatchObject({
      status: 200,
      json: { outcome: "ALREADY_COMPLETED", retryable: false },
    });
  });

  it.each([
    ["OPERATION_NOT_FOUND", false, 404, "FAILED"],
    ["OPERATION_NOT_ELIGIBLE", false, 422, "FAILED"],
    ["PROCESSING_IN_PROGRESS", true, 409, "PROCESSING_IN_PROGRESS"],
    ["VERSION_REMOVED_FROM_PROCESSING", false, 409, "STALE"],
    ["PERSISTENCE_FAILED", true, 503, "FAILED"],
    ["UPLOAD_FAILED", true, 503, "FAILED"],
    ["INVALID_SOURCE_URL", false, 422, "FAILED"],
  ] as const)(
    "maps %s with explicit retry advice",
    async (code, retryable, status, outcome) => {
      const { services, send } = await start();
      services.process.mockResolvedValueOnce({
        ok: false,
        operationId,
        failure: { stage: "database", code, retryable },
      });
      expect(
        await send(processPath, JSON.stringify(processOperation)),
      ).toMatchObject({ status, json: { outcome, retryable, code } });
    },
  );

  it("bounds concurrent work and holds capacity until a timed-out task actually settles", async () => {
    const { services, send, close } = await start(75);
    const settled =
      deferred<Awaited<ReturnType<MediaExecutionServices["process"]>>>();
    const signals: AbortSignal[] = [];
    services.process.mockImplementation(async (_, signal) => {
      signals.push(signal);
      return settled.promise;
    });
    try {
      const active = [
        send(processPath, JSON.stringify(processOperation)),
        send(processPath, JSON.stringify(processOperation)),
      ];
      await vi.waitFor(() => expect(signals).toHaveLength(2), { interval: 5 });
      expect(
        await send(processPath, JSON.stringify(processOperation)),
      ).toMatchObject({
        status: 503,
        json: { code: "PROCESSOR_OVERLOADED", retryable: true },
      });
      for (const response of await Promise.all(active))
        expect(response).toMatchObject({
          status: 504,
          json: { code: "EXECUTION_TIMEOUT", retryable: true },
        });
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(
        await send(processPath, JSON.stringify(processOperation)),
      ).toMatchObject({ status: 503, json: { code: "PROCESSOR_OVERLOADED" } });
    } finally {
      settled.resolve({ ...prepared, variants: [] });
    }
    expect(await close()).toBe(true);
  });

  it("propagates disconnects, drains work, and hides unexpected exception details", async () => {
    const { services, send, close } = await start();
    const started = deferred<AbortSignal>();
    services.process
      .mockImplementationOnce(async (_, signal) => {
        started.resolve(signal);
        await once(signal, "abort");
        throw new Error("internal credential@example.org");
      })
      .mockRejectedValueOnce(new Error("internal credential@example.org"));
    const client = new AbortController();
    const pending = send(
      processPath,
      JSON.stringify(processOperation),
      undefined,
      client.signal,
    );
    const signal = await started.promise;
    client.abort();
    await expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    const response = await send(processPath, JSON.stringify(processOperation));
    expect(response).toMatchObject({
      status: 503,
      json: { code: "EXECUTION_UNAVAILABLE", retryable: true },
    });
    expect(JSON.stringify(response.json)).not.toContain("credential");
    expect(await close()).toBe(true);
  });

  it("lets an accepted operation finish while shutting down", async () => {
    const { services, send, close } = await start();
    const started = deferred<AbortSignal>();
    const finished = deferred<void>();
    services.process.mockImplementationOnce(async (_, signal) => {
      started.resolve(signal);
      await finished.promise;
      return { ...prepared, variants: [] };
    });
    const response = send(processPath, JSON.stringify(processOperation));
    const signal = await started.promise;
    const shutdown = close(500, 500);
    finished.resolve();
    expect(await response).toMatchObject({
      status: 200,
      json: { outcome: "PREPARED" },
    });
    expect(await shutdown).toBe(true);
    expect(signal.aborted).toBe(false);
  });

  it("delegates bounded cleanup and targeted reconciliation and rejects arbitrary deletion or recovery input", async () => {
    const { services, send } = await start();
    for (const invalid of [
      { limit: 21 },
      { limit: 0 },
      { keys: ["users/avatar.webp"] },
      { retention: 0 },
    ])
      expect(await send(cleanupPath, JSON.stringify(invalid))).toMatchObject({
        status: 400,
      });
    expect(services.cleanup).not.toHaveBeenCalled();
    expect(
      await send(cleanupPath, JSON.stringify({ limit: 2, dryRun: true })),
    ).toMatchObject({
      status: 200,
      json: { outcome: "DRY_RUN", batch: { processed: 1, dryRun: true } },
    });
    expect(services.cleanup).toHaveBeenCalledWith(
      { limit: 2, dryRun: true },
      expect.any(AbortSignal),
    );
    const target = { mediaAssetId: "poster", mediaAssetVersionId: operationId };
    expect(
      await send(reconcilePath, JSON.stringify({ ...target, recover: true })),
    ).toMatchObject({ status: 400 });
    expect(services.reconcile).not.toHaveBeenCalled();
    expect(await send(reconcilePath, JSON.stringify(target))).toMatchObject({
      status: 200,
      json: { outcome: "HEALTHY" },
    });
    expect(services.reconcile).toHaveBeenCalledWith(
      target,
      expect.any(AbortSignal),
    );
  });

  it("rejects caller-selected batch targets and exposes interrupted recovery failures", async () => {
    const { services, send } = await start();
    const input = { recoverProcessing: false };
    expect(
      await send(
        reconcileInterruptedPath,
        JSON.stringify({ ...input, keys: ["users/avatar.webp"] }),
      ),
    ).toMatchObject({ status: 400 });
    expect(services.reconcileInterrupted).not.toHaveBeenCalled();
    services.reconcileInterrupted.mockResolvedValue({
      discovered: 2,
      processed: 2,
      requeued: 0,
      resumedCleanup: 1,
      failed: 1,
      cancelled: false,
    });
    expect(
      await send(reconcileInterruptedPath, JSON.stringify(input)),
    ).toMatchObject({
      status: 503,
      json: {
        outcome: "BATCH_WITH_FAILURES",
        retryable: true,
        reconciliation: { resumedCleanup: 1, failed: 1 },
      },
    });
    expect(services.reconcileInterrupted).toHaveBeenCalledWith(
      false,
      expect.any(AbortSignal),
    );
  });
});

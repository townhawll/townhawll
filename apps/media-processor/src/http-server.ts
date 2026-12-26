import { createHash, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { getOrCreateRequestId } from "@townhawll/observability/context";
import { createLogger } from "@townhawll/observability/logger";
import { mediaSwitchEnabled } from "@townhawll/config/queue-env";
import type { CatalogueMediaSwitch } from "@townhawll/db/media-controls";
import { z } from "zod";

import {
  isCatalogueMediaIdentifier,
  isMediaOperationId,
} from "./catalogue-media-request.js";
import type { createCoverMediaServices } from "./cover-media.js";
import type { MediaExecutionServices } from "./execute-catalogue-media.js";
import { maxConcurrentImages } from "./processor.js";

type CoverServices = ReturnType<typeof createCoverMediaServices>;

const maxBodyBytes = 4096;
const bodyTimeoutMs = 5_000;
const mediaOwner = z.strictObject({
  mediaAssetId: z.string().refine(isCatalogueMediaIdentifier),
  ownerType: z.enum(["TITLE", "SEASON", "PERSON"]),
  ownerId: z.string().refine(isCatalogueMediaIdentifier),
});
const schemas = {
  "/internal/media/history": mediaOwner,
  "/internal/media/inactive-artwork": z.strictObject({
    titleId: z.string().refine(isCatalogueMediaIdentifier),
  }),
  "/internal/media/cleanup-artwork": z.strictObject({
    titleId: z.string().refine(isCatalogueMediaIdentifier),
    mediaAssetId: z.string().refine(isCatalogueMediaIdentifier),
    mediaAssetVersionId: z.string().refine(isCatalogueMediaIdentifier),
  }),
  "/internal/media/rollback": mediaOwner.extend({
    mediaAssetVersionId: z.string().refine(isCatalogueMediaIdentifier),
    expectedCurrentVersionId: z.string().refine(isCatalogueMediaIdentifier),
    expectedLifecycleRevision: z.int().nonnegative(),
  }),
  "/internal/media/process": z.strictObject({
    operationId: z.string().refine(isMediaOperationId),
    kind: z.literal("COVER").optional(),
  }),
  "/internal/media/cleanup": z.strictObject({
    limit: z.int().min(1).max(20).optional(),
    dryRun: z.boolean().optional(),
  }),
  "/internal/media/reconcile": z.strictObject({
    mediaAssetId: z.string().refine(isCatalogueMediaIdentifier),
    mediaAssetVersionId: z.string().refine(isCatalogueMediaIdentifier),
  }),
  "/internal/media/reconcile-interrupted": z.strictObject({
    recoverProcessing: z.boolean(),
  }),
};
type ExecutionPath = keyof typeof schemas;
export type MediaExecutionRequest<Path extends ExecutionPath> = z.infer<
  (typeof schemas)[Path]
>;
type ReconciliationOutcome = Awaited<
  ReturnType<MediaExecutionServices["reconcile"]>
>["outcome"];
export type MediaExecutionResponse = {
  ok: boolean;
  outcome:
    | ReconciliationOutcome
    | "PREPARED"
    | "ALREADY_COMPLETED"
    | "ACTIVATED"
    | "ALREADY_ACTIVE"
    | "ROLLED_BACK"
    | "HISTORY"
    | "INACTIVE_ARTWORK"
    | "CLEANED"
    | "ALREADY_CLEANED"
    | "SKIPPED"
    | "PARTIAL"
    | "STALE"
    | "CANCELLED"
    | "DRY_RUN"
    | "BATCH_COMPLETED"
    | "BATCH_WITH_FAILURES";
  retryable: boolean;
  code?: string;
  stage?: string;
  operationId?: string;
  mediaAssetId?: string;
  mediaAssetVersionId?: string;
  requestId: string;
  reconciliation?: Awaited<
    ReturnType<MediaExecutionServices["reconcileInterrupted"]>
  >;
  history?: Extract<
    Awaited<ReturnType<MediaExecutionServices["history"]>>,
    { ok: true }
  >["versions"];
  inactiveArtwork?: {
    maintenanceEnabled: boolean;
    versions: NonNullable<
      Awaited<ReturnType<MediaExecutionServices["inactiveArtwork"]>>
    >;
  };
  batch?: {
    dryRun: boolean;
    discovered: number;
    processed: number;
    cleaned: number;
    skipped: number;
    permanentFailures: number;
    retryableFailures: number;
    partial: number;
  };
};
type Outcome = Omit<MediaExecutionResponse, "requestId">;
type Reply = (status: number, outcome: Outcome) => void;

function failure(code: string, retryable = false): Outcome {
  return { ok: false, outcome: "FAILED", code, retryable };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function readJson(
  request: IncomingMessage,
  signal: AbortSignal,
): Promise<unknown> {
  if (
    request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new RequestError(415, "JSON_REQUIRED");
  if (Number(request.headers["content-length"]) > maxBodyBytes)
    throw new RequestError(413, "BODY_TOO_LARGE");
  const bodySignal = AbortSignal.any([
    signal,
    AbortSignal.timeout(bodyTimeoutMs),
  ]);
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    function finish(error?: Error) {
      request.pause();
      request.off("data", receive);
      request.off("end", end);
      bodySignal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, length));
    }
    function receive(chunk: Buffer) {
      length += chunk.length;
      if (length > maxBodyBytes)
        finish(new RequestError(413, "BODY_TOO_LARGE"));
      else chunks.push(chunk);
    }
    function end() {
      finish();
    }
    function abort() {
      finish(new RequestError(408, "BODY_TIMEOUT"));
    }
    request.on("data", receive);
    request.once("end", end);
    bodySignal.addEventListener("abort", abort, { once: true });
    if (bodySignal.aborted) abort();
  });
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(body),
    ) as unknown;
  } catch {
    throw new RequestError(400, "INVALID_JSON");
  }
}

function failureStatus(code: string, retryable: boolean) {
  if (
    [
      "OPERATION_NOT_FOUND",
      "OWNER_NOT_FOUND",
      "ASSET_NOT_FOUND",
      "VERSION_NOT_FOUND",
    ].includes(code)
  )
    return 404;
  if (
    [
      "VERSION_REMOVED_FROM_PROCESSING",
      "OPERATION_CONFLICT",
      "VERSION_OWNERSHIP_CONFLICT",
      "PROCESSING_IN_PROGRESS",
      "SELECTION_SUPERSEDED",
      "CURRENT_VERSION_CHANGED",
    ].includes(code)
  )
    return 409;
  return retryable ? 503 : 422;
}

async function execute(
  path: ExecutionPath,
  body: unknown,
  services: MediaExecutionServices,
  signal: AbortSignal,
  reply: Reply,
  mediaEnabled: (key: CatalogueMediaSwitch) => Promise<boolean>,
  covers?: CoverServices,
) {
  switch (path) {
    case "/internal/media/inactive-artwork": {
      const { titleId } = schemas[path].parse(body);
      const versions = await services.inactiveArtwork(titleId);
      if (!versions) {
        reply(404, failure("OWNER_NOT_FOUND"));
        return;
      }
      reply(200, {
        ok: true,
        outcome: "INACTIVE_ARTWORK",
        retryable: false,
        inactiveArtwork: {
          versions,
          maintenanceEnabled:
            mediaSwitchEnabled(process.env.MEDIA_MAINTENANCE_ENABLED) &&
            (await mediaEnabled("MAINTENANCE")),
        },
      });
      return;
    }
    case "/internal/media/cleanup-artwork": {
      const target = schemas[path].parse(body);
      const result = await services.cleanupArtwork(target, signal);
      if (result.ok && result.outcome !== "DRY_RUN")
        reply(200, { ok: true, outcome: result.outcome, retryable: false });
      else if (!result.ok)
        reply(failureStatus(result.code, result.retryable), {
          ok: false,
          outcome: result.outcome,
          code: result.code,
          retryable: result.retryable,
        });
      else reply(503, failure("EXECUTION_UNAVAILABLE", true));
      return;
    }
    case "/internal/media/history": {
      const input = schemas[path].parse(body);
      const result = await services.history(input);
      reply(
        result.ok ? 200 : 404,
        result.ok
          ? {
              ok: true,
              outcome: "HISTORY",
              retryable: false,
              history: result.versions,
            }
          : failure(result.code),
      );
      return;
    }
    case "/internal/media/rollback": {
      const input = schemas[path].parse(body);
      const result = await services.rollback(input);
      reply(
        result.ok ? 200 : failureStatus(result.code, result.retryable),
        result.ok
          ? {
              ok: true,
              outcome:
                result.outcome === "ALREADY_ACTIVE"
                  ? "ALREADY_ACTIVE"
                  : "ROLLED_BACK",
              retryable: false,
            }
          : failure(result.code, result.retryable),
      );
      return;
    }
    case "/internal/media/process": {
      const { operationId, kind } = schemas[path].parse(body);
      if (kind === "COVER") {
        if (!covers) {
          reply(503, {
            ...failure("PROCESSOR_CONFIGURATION_INVALID", true),
            operationId,
          });
          return;
        }
        const cover = await covers.process(operationId, signal);
        reply(cover.ok ? 200 : failureStatus(cover.code, cover.retryable), {
          ...cover,
          operationId,
        });
        return;
      }
      const result = await services.process(operationId, signal);
      const { mediaAssetId } = result;
      const identity = {
        operationId,
        ...(mediaAssetId && { mediaAssetId }),
        mediaAssetVersionId: operationId,
      };
      if (result.ok) {
        reply(200, {
          ...identity,
          ok: true,
          outcome:
            "activation" in result
              ? result.activation === "ALREADY_ACTIVE"
                ? "ALREADY_ACTIVE"
                : "ACTIVATED"
              : result.reused
                ? "ALREADY_COMPLETED"
                : "PREPARED",
          retryable: false,
        });
      } else {
        const { code, retryable, stage } = result.failure;
        const outcome =
          code === "PROCESSING_IN_PROGRESS"
            ? "PROCESSING_IN_PROGRESS"
            : code === "VERSION_REMOVED_FROM_PROCESSING" ||
                code === "OPERATION_CONFLICT" ||
                code === "SELECTION_SUPERSEDED" ||
                code === "CURRENT_VERSION_CHANGED"
              ? "STALE"
              : "FAILED";
        reply(failureStatus(code, retryable), {
          ...identity,
          ok: false,
          outcome,
          code,
          retryable,
          stage,
        });
      }
      return;
    }
    case "/internal/media/cleanup": {
      const { limit, dryRun } = schemas[path].parse(body);
      if (!dryRun) await covers?.cleanup(signal, limit);
      const result = await services.cleanup(
        {
          ...(limit !== undefined && { limit }),
          ...(dryRun !== undefined && { dryRun }),
        },
        signal,
      );
      const {
        discovered,
        processed,
        cleaned,
        skipped,
        permanentFailures,
        retryableFailures,
        partial,
        cancelled,
      } = result;
      const retryable = cancelled || retryableFailures > 0;
      reply(retryable ? 503 : permanentFailures ? 422 : 200, {
        ok: !retryable && permanentFailures === 0,
        outcome: cancelled
          ? "CANCELLED"
          : retryable || permanentFailures
            ? "BATCH_WITH_FAILURES"
            : result.dryRun
              ? "DRY_RUN"
              : "BATCH_COMPLETED",
        retryable,
        batch: {
          dryRun: result.dryRun,
          discovered,
          processed,
          cleaned,
          skipped,
          permanentFailures,
          retryableFailures,
          partial,
        },
      });
      return;
    }
    case "/internal/media/reconcile-interrupted": {
      const { recoverProcessing } = schemas[path].parse(body);
      await covers?.cleanup(signal);
      const result = await services.reconcileInterrupted(
        recoverProcessing &&
          mediaSwitchEnabled(process.env.MEDIA_PROCESSING_ENABLED) &&
          (await mediaEnabled("PROCESSING")),
        signal,
      );
      const ok = !result.failed && !result.cancelled;
      reply(ok ? 200 : 503, {
        ok,
        retryable: !ok,
        outcome: ok ? "BATCH_COMPLETED" : "BATCH_WITH_FAILURES",
        reconciliation: result,
      });
      return;
    }
    case "/internal/media/reconcile": {
      const target = schemas[path].parse(body);
      const result = await services.reconcile(target, signal);
      const retryable = result.ok
        ? result.outcome === "PROCESSING_IN_PROGRESS"
        : result.retryable;
      reply(
        result.ok
          ? retryable
            ? 409
            : 200
          : failureStatus(result.code, retryable),
        {
          ...target,
          ok: result.ok,
          outcome: result.outcome,
          retryable,
          ...(!result.ok && {
            code: result.code,
            ...(result.stage && { stage: result.stage }),
          }),
        },
      );
    }
  }
}

export function createMediaHttpServer(options: {
  secret: string;
  services: MediaExecutionServices;
  covers?: CoverServices;
  executionTimeoutMs?: number;
  mediaEnabled?: (key: CatalogueMediaSwitch) => Promise<boolean>;
}) {
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(options.secret))
    throw new Error("Media processor invocation secret is missing or invalid.");
  const expected = digest(options.secret);
  const logger = createLogger("media-processor.http", process.stderr);
  const active = new Map<AbortController, Promise<void>>();
  const mediaEnabled = options.mediaEnabled ?? (() => Promise.resolve(true));
  let stopping = false;

  function handle(request: IncomingMessage, response: ServerResponse) {
    const started = performance.now();
    const suppliedId = request.headers["x-request-id"];
    const requestId = getOrCreateRequestId({
      get: () =>
        typeof suppliedId === "string" &&
        !timingSafeEqual(digest(suppliedId), expected)
          ? suppliedId
          : null,
    });
    const path = request.url;
    const endpoint =
      path && Object.hasOwn(schemas, path)
        ? (path as ExecutionPath)
        : undefined;
    const reply: Reply = (status, outcome) => {
      if (response.writableEnded || response.destroyed) return;
      const payload: MediaExecutionResponse = { ...outcome, requestId };
      response.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-request-id": requestId,
        ...(status === 401 && { "www-authenticate": "Bearer" }),
        ...(status === 405 && { allow: endpoint ? "POST" : "GET" }),
      });
      response.end(JSON.stringify(payload));
      const { inactiveArtwork, ...logged } = payload;
      logger[status >= 500 ? "warn" : "info"](
        {
          event: "media_processor.http_result",
          ...logged,
          ...(inactiveArtwork && {
            inactiveVersions: inactiveArtwork.versions.length,
          }),
          endpoint: endpoint ?? (path === "/health" ? "/health" : undefined),
          status,
          durationMs: performance.now() - started,
        },
        "Media processor request finished",
      );
    };

    if (stopping) {
      response.setHeader("connection", "close");
      return reply(503, failure("SHUTTING_DOWN", true));
    }
    if (path === "/health" && request.method === "GET")
      return reply(200, { ok: true, outcome: "HEALTHY", retryable: false });
    // Close on early rejection without consuming an untrusted body.
    if (!endpoint || request.method !== "POST") {
      response.setHeader("connection", "close");
      const known = endpoint || path === "/health";
      return reply(
        known ? 405 : 404,
        failure(known ? "METHOD_NOT_ALLOWED" : "NOT_FOUND"),
      );
    }
    const token = /^Bearer ([a-zA-Z0-9_-]{32,256})$/i.exec(
      request.headers.authorization ?? "",
    )?.[1];
    if (!token || !timingSafeEqual(digest(token), expected)) {
      response.setHeader("connection", "close");
      return reply(401, failure("UNAUTHORIZED"));
    }
    const flag =
      endpoint === "/internal/media/process"
        ? process.env.MEDIA_PROCESSING_ENABLED
        : process.env.MEDIA_MAINTENANCE_ENABLED;
    const readOnly =
      endpoint === "/internal/media/history" ||
      endpoint === "/internal/media/inactive-artwork";
    if (!readOnly && !mediaSwitchEnabled(flag)) {
      response.setHeader("connection", "close");
      return reply(
        503,
        failure(
          endpoint === "/internal/media/process"
            ? "PROCESSING_PAUSED"
            : "MAINTENANCE_PAUSED",
          true,
        ),
      );
    }
    if (active.size >= maxConcurrentImages) {
      response.setHeader("connection", "close");
      return reply(503, failure("PROCESSOR_OVERLOADED", true));
    }
    if (request.headers.expect?.toLowerCase() === "100-continue")
      response.writeContinue();

    const controller = new AbortController();
    const cancel = () => {
      if (response.writableEnded) return;
      controller.abort();
      logger.info(
        { event: "media_processor.client_disconnected", requestId, endpoint },
        "Media processor client disconnected",
      );
    };
    response.once("close", cancel);
    request.once("error", cancel);
    const work = (async () => {
      let timeout: NodeJS.Timeout | undefined;
      try {
        const body = await readJson(request, controller.signal);
        const operationId =
          endpoint === "/internal/media/process" &&
          body &&
          typeof body === "object" &&
          "operationId" in body &&
          isMediaOperationId(body.operationId)
            ? body.operationId
            : undefined;
        timeout = setTimeout(() => {
          controller.abort();
          reply(504, {
            ...failure("EXECUTION_TIMEOUT", true),
            ...(operationId && { operationId }),
          });
        }, options.executionTimeoutMs ?? 120_000);
        const processing = endpoint === "/internal/media/process";
        if (
          !readOnly &&
          !(await mediaEnabled(processing ? "PROCESSING" : "MAINTENANCE"))
        ) {
          reply(
            503,
            failure(
              processing ? "PROCESSING_PAUSED" : "MAINTENANCE_PAUSED",
              true,
            ),
          );
          return;
        }
        if (controller.signal.aborted) return;
        await execute(
          endpoint,
          body,
          options.services,
          controller.signal,
          reply,
          mediaEnabled,
          options.covers,
        );
      } catch (error) {
        if (error instanceof RequestError) {
          if (!response.headersSent && !response.destroyed)
            response.setHeader("connection", "close");
          reply(
            error.status,
            failure(error.code, error.code === "BODY_TIMEOUT"),
          );
        } else if (error instanceof z.ZodError)
          reply(400, failure("INVALID_REQUEST"));
        else if (controller.signal.aborted)
          reply(503, failure("CANCELLED", true));
        else reply(503, failure("EXECUTION_UNAVAILABLE", true));
      } finally {
        clearTimeout(timeout);
        response.off("close", cancel);
        active.delete(controller);
      }
    })();
    active.set(controller, work);
  }

  const server = createServer(
    { headersTimeout: 10_000, requestTimeout: 15_000 },
    handle,
  );
  server.on("checkContinue", handle);
  let shutdown: Promise<boolean> | undefined;
  function close(graceMs = 20_000, cancelMs = 5_000) {
    if (shutdown) return shutdown;
    stopping = true;
    const stopped = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    const finished = Promise.all([stopped, ...active.values()]).then(
      () => true,
    );
    shutdown = (async () => {
      if (await Promise.race([finished, delay(graceMs, false, { ref: false })]))
        return true;
      for (const controller of active.keys()) controller.abort();
      server.closeAllConnections();
      return Promise.race([finished, delay(cancelMs, false, { ref: false })]);
    })();
    return shutdown;
  }
  return { server, close };
}

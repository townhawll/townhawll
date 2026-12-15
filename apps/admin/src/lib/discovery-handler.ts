import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import {
  CatalogueDiscoveryError,
  discoveryRequestSchema,
} from "@townhawll/content/discovery-contracts";
import type { createCatalogueDiscoveryService } from "@townhawll/content/discovery";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { isSameAdminOrigin } from "./request-origin";

type Service = ReturnType<typeof createCatalogueDiscoveryService>;
async function readInput(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new CatalogueDiscoveryError("INVALID_INPUT");
  const reader = request.body?.getReader();
  if (!reader) throw new CatalogueDiscoveryError("INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 32 * 1024) {
        await reader.cancel();
        throw new CatalogueDiscoveryError("INVALID_INPUT");
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new CatalogueDiscoveryError("INVALID_INPUT");
  } finally {
    reader.releaseLock();
  }
}

export function createDiscoveryHandler(service: Service) {
  return async function POST(request: Request) {
    const requestId = getOrCreateRequestId(request.headers);
    const headers = { "cache-control": "no-store", "x-request-id": requestId };
    try {
      if (!isSameAdminOrigin(request))
        throw new CatalogueDiscoveryError("FORBIDDEN");
      const parsed = discoveryRequestSchema.safeParse(await readInput(request));
      if (!parsed.success) throw new CatalogueDiscoveryError("INVALID_INPUT");
      const input = parsed.data;
      const data =
        input.action === "search"
          ? await service.search(input.input, requestId, request.signal)
          : input.action === "check"
            ? await service.check(input.source, requestId, request.signal)
            : await service.generate(
                input.source,
                requestId,
                request.signal,
                input.distinctTitle,
              );
      if (
        input.action === "generate" &&
        "status" in data &&
        data.status === "draft"
      )
        revalidatePath("/content/new");
      return Response.json({ ok: true, data }, { headers });
    } catch (error) {
      if (error instanceof EditorialDraftError)
        return Response.json(
          { ok: false, code: error.code, error: error.message, requestId },
          {
            status:
              error.code === "AUTH_REQUIRED"
                ? 401
                : error.code === "FORBIDDEN"
                  ? 403
                  : error.code === "NOT_FOUND"
                    ? 404
                    : [
                          "GAME_BUNDLE_UNSUPPORTED",
                          "GAME_MOD_UNSUPPORTED",
                        ].includes(error.code)
                      ? 400
                      : error.code === "IN_USE" || error.code === "CONFLICT"
                        ? 409
                        : error.code === "RATE_LIMITED"
                          ? 429
                          : 503,
            headers,
          },
        );
      const safe =
        error instanceof CatalogueDiscoveryError
          ? error
          : new CatalogueDiscoveryError("UNEXPECTED");
      const status =
        safe.code === "AUTH_REQUIRED"
          ? 401
          : safe.code === "FORBIDDEN"
            ? 403
            : safe.code === "RATE_LIMITED"
              ? 429
              : safe.code === "SOURCE_EXPIRED"
                ? 409
                : safe.code === "NOT_FOUND"
                  ? 404
                  : safe.code === "CHECK_FAILED"
                    ? 503
                    : safe.code === "PROVIDER_UNAVAILABLE"
                      ? 502
                      : safe.code === "CANCELLED"
                        ? 499
                        : safe.code === "UNEXPECTED"
                          ? 500
                          : 400;
      if (safe.code === "UNEXPECTED")
        Sentry.captureException(safe, {
          extra: { requestId, operation: "catalogue.discovery" },
        });
      return Response.json(
        { ok: false, code: safe.code, error: safe.message, requestId },
        { status, headers },
      );
    }
  };
}

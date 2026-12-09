import { getOrCreateRequestId } from "@townhawll/observability/context";
import { EnrichmentError } from "@townhawll/ai";
import type { createEditorialEnrichmentService } from "@townhawll/ai/editorial-server";
import { createLogger } from "@townhawll/observability/logger";
import { isSameAdminOrigin } from "./request-origin";

export function createAiEditorialHandler(
  service: Pick<ReturnType<typeof createEditorialEnrichmentService>, "execute">,
) {
  return async function POST(request: Request) {
    const requestId = getOrCreateRequestId(request.headers),
      headers = { "cache-control": "no-store", "x-request-id": requestId };
    try {
      if (!isSameAdminOrigin(request)) throw new EnrichmentError("FORBIDDEN");
      if (!request.headers.get("content-type")?.startsWith("application/json"))
        throw new EnrichmentError("INVALID_INPUT");
      const reader = request.body?.getReader();
      if (!reader) throw new EnrichmentError("INVALID_INPUT");
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 4096) {
            await reader.cancel();
            throw new EnrichmentError("INVALID_INPUT");
          }
          chunks.push(part.value);
        }
      } finally {
        reader.releaseLock();
      }
      let input: unknown;
      try {
        input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw new EnrichmentError("INVALID_INPUT");
      }
      const result = await service.execute(input, requestId);
      const draft = result.draft;
      return Response.json(
        {
          ok: true,
          data: {
            state: result.state,
            ...(draft
              ? {
                  draft: {
                    id: draft.id,
                    revision: draft.revision,
                    status: draft.status,
                    currentStep: draft.currentStep,
                    updatedAt: draft.updatedAt,
                    edits: draft.document.edits,
                  },
                }
              : {}),
          },
        },
        { headers },
      );
    } catch (error) {
      const safe =
        error instanceof EnrichmentError
          ? error
          : new EnrichmentError("UNAVAILABLE");
      if (safe.code === "UNAVAILABLE")
        createLogger("admin.ai").error(
          { event: "ai.editorial.unavailable", requestId },
          "Editorial enrichment is unavailable.",
        );
      return Response.json(
        { ok: false, code: safe.code, error: safe.message },
        {
          headers,
          status:
            safe.code === "FORBIDDEN"
              ? 403
              : safe.code === "NOT_FOUND"
                ? 404
                : ["CONFLICT", "ACTIVE_OPERATION"].includes(safe.code)
                  ? 409
                  : safe.code === "INVALID_INPUT"
                    ? 400
                    : safe.code === "RATE_LIMITED"
                      ? 429
                      : 503,
        },
      );
    }
  };
}

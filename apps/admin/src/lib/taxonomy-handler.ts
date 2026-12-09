import * as Sentry from "@sentry/nextjs";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { TaxonomyError } from "@townhawll/content/taxonomy-contracts";
import type { createTaxonomyService } from "@townhawll/content/taxonomy-server";
import { isSameAdminOrigin } from "./request-origin";
export function createTaxonomyHandler(
  service: Pick<
    ReturnType<typeof createTaxonomyService>,
    "vocabulary" | "list" | "detail" | "previewMerge" | "mutate"
  >,
) {
  return async function handle(request: Request) {
    const requestId = getOrCreateRequestId(request.headers),
      headers = { "cache-control": "no-store", "x-request-id": requestId };
    try {
      let data: unknown;
      if (request.method === "GET") {
        const params = new URL(request.url).searchParams,
          view = params.get("view");
        if (view === "vocabulary") data = await service.vocabulary();
        else if (view === "detail")
          data = await service.detail(
            params.get("kind"),
            params.get("id") ?? "",
          );
        else if (view === "merge")
          data = await service.previewMerge(
            params.get("kind"),
            params.get("id") ?? "",
            params.get("destinationId") ?? "",
          );
        else data = await service.list(Object.fromEntries(params));
      } else {
        if (
          request.method !== "POST" ||
          !isSameAdminOrigin(request) ||
          !request.headers.get("content-type")?.startsWith("application/json")
        )
          throw new TaxonomyError("FORBIDDEN");
        const reader = request.body?.getReader();
        if (!reader) throw new TaxonomyError("INVALID_INPUT");
        let bytes = 0;
        const chunks: Uint8Array[] = [];
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > 16384) {
              await reader.cancel();
              throw new TaxonomyError("INVALID_INPUT");
            }
            chunks.push(part.value);
          }
        } finally {
          reader.releaseLock();
        }
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          throw new TaxonomyError("INVALID_INPUT");
        }
        data = await service.mutate(body, requestId);
      }
      return Response.json({ ok: true, data }, { headers });
    } catch (error) {
      const safe =
        error instanceof TaxonomyError
          ? error
          : new TaxonomyError("UNAVAILABLE");
      if (safe.code === "UNAVAILABLE")
        Sentry.captureException(safe, {
          extra: { requestId, operation: "taxonomy" },
        });
      return Response.json(
        { ok: false, error: safe.message, code: safe.code, requestId },
        {
          headers,
          status:
            safe.code === "RATE_LIMITED"
              ? 429
              : safe.code === "AUTH_REQUIRED"
                ? 401
                : safe.code === "FORBIDDEN"
                  ? 403
                  : safe.code === "NOT_FOUND"
                    ? 404
                    : safe.code === "CONFLICT"
                      ? 409
                      : safe.code === "UNAVAILABLE"
                        ? 503
                        : 400,
        },
      );
    }
  };
}

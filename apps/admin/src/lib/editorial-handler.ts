import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import {
  editorialRequestSchema,
  EditorialDraftError,
} from "@townhawll/content/editorial-contracts";
import type { createEditorialService } from "@townhawll/content/editorial-server";
import { isSameAdminOrigin } from "./request-origin";

export function createEditorialHandler(
  service: Pick<
    ReturnType<typeof createEditorialService>,
    | "get"
    | "save"
    | "submit"
    | "review"
    | "discard"
    | "person"
    | "biographies"
    | "biography"
    | "mediaStatus"
    | "mediaHistory"
    | "replaceMedia"
    | "rollbackMedia"
    | "retryMedia"
  > &
    Partial<
      Pick<
        ReturnType<typeof createEditorialService>,
        "gameImport" | "gameChildren"
      >
    >,
) {
  return async function POST(request: Request) {
    const requestId = getOrCreateRequestId(request.headers),
      headers = { "cache-control": "no-store", "x-request-id": requestId };
    try {
      if (!isSameAdminOrigin(request))
        throw new EditorialDraftError("FORBIDDEN");
      if (!request.headers.get("content-type")?.startsWith("application/json"))
        throw new EditorialDraftError("INVALID_INPUT");
      const reader = request.body?.getReader();
      if (!reader) throw new EditorialDraftError("INVALID_INPUT");
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 1100 * 1024) {
            await reader.cancel();
            throw new EditorialDraftError("INVALID_INPUT");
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
        throw new EditorialDraftError("INVALID_INPUT");
      }
      const parsed = editorialRequestSchema.safeParse(input);
      if (!parsed.success) throw new EditorialDraftError("INVALID_INPUT");
      const value = parsed.data;
      const receipt = (draft: Awaited<ReturnType<typeof service.get>>) => ({
        id: draft.id,
        revision: draft.revision,
        status: draft.status,
        currentStep: draft.currentStep,
        updatedAt: draft.updatedAt,
        edits: draft.document.edits,
        personDetails: draft.document.personDetails,
        biographies: draft.document.biographies,
        biographyReviews: draft.document.biographyReviews,
      });
      let data: unknown;
      if (
        value.action === "draftGameChildren" ||
        value.action === "refreshDraftGameChildren"
      ) {
        if (!service.gameChildren)
          throw new EditorialDraftError("INVALID_INPUT");
        const gameChildren = await service.gameChildren(value, requestId);
        return Response.json({ ok: true, data: gameChildren }, { headers });
      }
      if (value.action === "mediaStatus") {
        const status = await service.mediaStatus(value.id, requestId);
        return Response.json({ ok: true, data: status }, { headers });
      }
      if (value.action === "mediaHistory") {
        const history = await service.mediaHistory(
          value.id,
          value.assetId,
          requestId,
        );
        return Response.json({ ok: true, data: history }, { headers });
      }
      if (
        value.action === "gameImportPlan" ||
        value.action === "classifyGame" ||
        value.action === "saveGameChild" ||
        value.action === "reviewGameChild" ||
        value.action === "submitGameChild" ||
        value.action === "discardGameChild"
      ) {
        if (!service.gameImport) throw new EditorialDraftError("INVALID_INPUT");
        data = await service.gameImport(value, requestId);
      } else if (value.action === "retryMedia")
        data = await service.retryMedia(value.id, value.operationId, requestId);
      else if (value.action === "replaceMedia")
        data = await service.replaceMedia(value, requestId);
      else if (value.action === "rollbackMedia")
        data = await service.rollbackMedia(value, requestId);
      else if (value.action === "save")
        data = receipt(
          await service.save(
            {
              id: value.id,
              revision: value.revision,
              currentStep: value.currentStep,
              edits: value.edits,
            },
            requestId,
          ),
        );
      else if (value.action === "person")
        data = receipt(await service.person(value, requestId));
      else if (value.action === "biographies")
        data = receipt(await service.biographies(value, requestId));
      else if (value.action === "biography")
        data = receipt(await service.biography(value, requestId));
      else if (value.action === "submit")
        data = await service.submit(value, requestId);
      else if (value.action === "review") {
        const result = await service.review(value, requestId);
        data = { draft: receipt(result.draft), review: result.review };
      } else data = await service.discard(value, requestId);
      revalidatePath("/content/new");
      revalidatePath(`/content/drafts/${value.id}`);
      return Response.json({ ok: true, data }, { headers });
    } catch (error) {
      const safe =
        error instanceof EditorialDraftError
          ? error
          : new EditorialDraftError("UNAVAILABLE");
      if (safe.code === "UNAVAILABLE")
        Sentry.captureException(safe, {
          extra: { requestId, operation: "editorial.draft" },
        });
      return Response.json(
        { ok: false, code: safe.code, error: safe.message, requestId },
        {
          status:
            safe.code === "AUTH_REQUIRED"
              ? 401
              : safe.code === "FORBIDDEN"
                ? 403
                : safe.code === "NOT_FOUND"
                  ? 404
                  : [
                        "CONFLICT",
                        "IN_USE",
                        "NOT_READY",
                        "IMPORTED",
                        "IMPORT_DUPLICATE",
                        "IMPORT_RELATION_CONFLICT",
                        "GAME_CLASSIFICATION_REQUIRED",
                        "GAME_BUNDLE_UNSUPPORTED",
                        "GAME_MOD_UNSUPPORTED",
                        "GAME_PARENT_REQUIRED",
                        "GAME_CHILD_INVALID",
                        "GAME_CHILD_REFERENCE_INVALID",
                        "FRANCHISE_NAME_EXISTS",
                        "MEDIA_RETRY_UNAVAILABLE",
                        "MEDIA_SELECTION_CONFLICT",
                        "MEDIA_ROLLBACK_UNAVAILABLE",
                      ].includes(safe.code)
                    ? 409
                    : safe.code === "RATE_LIMITED"
                      ? 429
                      : safe.code === "INVALID_INPUT"
                        ? 400
                        : 503,
          headers,
        },
      );
    }
  };
}

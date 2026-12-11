import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import {
  collectionCoverMaxBytes,
  CollectionCoverConflictError,
} from "@townhawll/content/collection-covers";
import { CollectionOperationError } from "@townhawll/content/collections";
import { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import { createLogger, serializeSafeError } from "@townhawll/observability";

import { getCurrentStaff } from "@/lib/current-staff";

export const runtime = "nodejs";
const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie",
  "x-content-type-options": "nosniff",
};
const log = createLogger("admin.editorial-collections");
type Route = { params: Promise<{ id: string }> };

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

async function authorizedStaff() {
  const staff = await getCurrentStaff();
  return staff && hasPermission(staff.roles, PERMISSION.EDITORIAL_MANAGE)
    ? staff
    : null;
}

export async function GET(_request: Request, { params }: Route) {
  const staff = await authorizedStaff();
  const { id } = await params;
  if (!staff || !/^[a-z0-9_-]{1,128}$/i.test(id))
    return new Response(null, { status: 404, headers });
  const object = await editorialCollectionsAdmin.cover(staff, id);
  if (!object) return new Response(null, { status: 404, headers });
  return new Response(new Blob([Uint8Array.from(object.body)]), {
    headers: { ...headers, "content-type": object.contentType },
  });
}

async function change(request: Request, { params }: Route, remove: boolean) {
  const origin = request.headers.get("origin");
  // The browser must send this custom header. Cross-origin requests require a preflight.
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    request.headers.get("x-editorial-cover") !== "1" ||
    (origin &&
      origin !== new URL(request.url).origin &&
      origin !==
        `${new URL(request.url).protocol}//${request.headers.get("host")}`)
  ) {
    return failure("This request is not allowed.", 403);
  }
  const staff = await authorizedStaff();
  if (!staff) return failure("Editorial permission is required.", 403);
  const { id } = await params;
  try {
    if (remove) {
      await editorialCollectionsAdmin.updateCover(
        staff,
        { collectionId: id },
        "Removed the editorial collection cover.",
      );
    } else {
      const reader = request.body?.getReader();
      if (!reader) return failure("Choose an image to upload.", 400);
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > collectionCoverMaxBytes) {
            await reader.cancel();
            return failure("Choose an image up to 5 MB.", 413);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const type = request.headers.get("content-type");
      await editorialCollectionsAdmin.updateCover(
        staff,
        {
          collectionId: id,
          bytes: Buffer.concat(chunks),
          ...(type && { claimedContentType: type }),
        },
        "Uploaded an editorial collection cover.",
      );
    }
    return new Response(null, { status: 204, headers });
  } catch (error) {
    if (error instanceof CollectionOperationError)
      return failure("Collection unavailable.", 404);
    if (error instanceof CollectionCoverConflictError)
      return failure(error.message, 409);
    if (error instanceof Error && error.name === "StorageValidationError")
      return failure(error.message, 400);
    if (error instanceof Error && error.name === "ZodError")
      return failure("Invalid collection.", 400);
    log.error({
      event: "editorial_collection_cover_failed",
      error: serializeSafeError(error),
    });
    return failure("Unable to change the cover. Try again.", 500);
  }
}

export async function POST(request: Request, context: Route) {
  return change(request, context, false);
}

export async function DELETE(request: Request, context: Route) {
  return change(request, context, true);
}

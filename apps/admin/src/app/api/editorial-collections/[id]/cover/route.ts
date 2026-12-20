import { after } from "next/server";
import { scheduleMediaDispatch } from "@townhawll/content/media-dispatch";
import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import { CollectionCoverConflictError } from "@townhawll/content/collection-covers";
import { CollectionOperationError } from "@townhawll/content/collections";
import { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import { createLogger, serializeSafeError } from "@townhawll/observability";

import {
  CoverBodyTooLargeError,
  EmptyCoverBodyError,
  readCoverUpload,
} from "@/lib/cover-upload-request";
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

export async function GET(request: Request, { params }: Route) {
  const staff = await authorizedStaff();
  const { id } = await params;
  if (!staff || !/^[a-z0-9_-]{1,128}$/i.test(id))
    return new Response(null, { status: 404, headers });
  if (new URL(request.url).searchParams.has("status")) {
    try {
      return Response.json(
        await editorialCollectionsAdmin.coverProgress(staff, id),
        { headers },
      );
    } catch {
      return failure("Collection unavailable.", 404);
    }
  }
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
        {
          collectionId: id,
          cancelOnly: new URL(request.url).searchParams.has("cancel"),
        },
        "Removed the editorial collection cover.",
      );
    } else {
      const result = await editorialCollectionsAdmin.updateCover(
        staff,
        { collectionId: id, ...(await readCoverUpload(request)) },
        "Uploaded an editorial collection cover.",
      );
      if ("jobId" in result)
        scheduleMediaDispatch(undefined, [result.jobId], after, "COVER");
    }
    return new Response(null, { status: remove ? 204 : 202, headers });
  } catch (error) {
    if (error instanceof CoverBodyTooLargeError)
      return failure(error.message, 413);
    if (error instanceof EmptyCoverBodyError)
      return failure(error.message, 400);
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

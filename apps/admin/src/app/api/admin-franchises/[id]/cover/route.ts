import { after } from "next/server";
import { scheduleMediaDispatch } from "@townhawll/content/media-dispatch";
import { hasPermission, PERMISSION } from "@townhawll/auth/permissions";
import {
  CoverTargetUnavailableError,
  FranchiseCoverConflictError,
  franchiseCovers,
} from "@townhawll/content/franchise-covers";
import {
  createLogger,
  getOrCreateRequestId,
  serializeSafeError,
} from "@townhawll/observability";
import {
  CoverBodyTooLargeError,
  EmptyCoverBodyError,
  readCoverUpload,
} from "@/lib/cover-upload-request";
import { getCurrentStaff } from "@/lib/current-staff";
import { isSameAdminOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie",
  "x-content-type-options": "nosniff",
};
const logger = createLogger("admin.franchise-covers");
type Route = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Route) {
  const staff = await getCurrentStaff();
  if (!staff || !hasPermission(staff.roles, PERMISSION.CONTENT_READ))
    return new Response(null, { status: 404, headers });
  try {
    const { id } = await params;
    if (new URL(request.url).searchParams.has("status")) {
      if (!hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE))
        return failure("Franchise unavailable.", 404);
      return Response.json(await franchiseCovers.progress(staff, id), {
        headers,
      });
    }
    const object = await franchiseCovers.read(staff, id);
    if (!object) return new Response(null, { status: 404, headers });
    return new Response(new Blob([Uint8Array.from(object.body)]), {
      headers: { ...headers, "content-type": object.contentType },
    });
  } catch (error) {
    logger.warn({
      event: "franchise_cover_read_failed",
      error: serializeSafeError(error),
    });
    return new Response(null, { status: 503, headers });
  }
}

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

async function change(request: Request, { params }: Route) {
  if (
    request.headers.get("x-editorial-cover") !== "1" ||
    !isSameAdminOrigin(request)
  )
    return failure("This request is not allowed.", 403);
  const staff = await getCurrentStaff();
  if (!staff || !hasPermission(staff.roles, PERMISSION.CONTENT_UPDATE))
    return failure("Catalogue update permission is required.", 403);
  try {
    const { id } = await params;
    const result = await franchiseCovers.write(
      staff,
      id,
      request.method === "DELETE" ? null : await readCoverUpload(request),
      getOrCreateRequestId(request.headers),
      new URL(request.url).searchParams.has("cancel"),
    );
    if ("jobId" in result)
      scheduleMediaDispatch(undefined, [result.jobId], after, "COVER");
    return new Response(null, {
      status: request.method === "DELETE" ? 204 : 202,
      headers,
    });
  } catch (error) {
    if (error instanceof CoverTargetUnavailableError)
      return failure(error.message, 404);
    if (error instanceof FranchiseCoverConflictError)
      return failure(error.message, 409);
    if (error instanceof CoverBodyTooLargeError)
      return failure(error.message, 413);
    if (
      error instanceof EmptyCoverBodyError ||
      (error instanceof Error && error.name === "StorageValidationError")
    )
      return failure(error.message, 400);
    if (error instanceof Error && error.name === "ZodError")
      return failure("Invalid franchise.", 400);
    logger.error({
      event: "franchise_cover_change_failed",
      error: serializeSafeError(error),
    });
    return failure("Could not change the franchise cover. Try again.", 500);
  }
}

export const POST = change;
export const DELETE = change;

import { after } from "next/server";
import { scheduleMediaDispatch } from "@townhawll/content/media-dispatch";
import {
  CommunityRestrictedError,
  requireVerifiedUser,
} from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import {
  CollectionCoverConflictError,
  readCollectionCover,
  readCollectionCoverProgress,
  removeCollectionCover,
  replaceCollectionCover,
} from "@townhawll/content/collection-covers";
import { CollectionOperationError } from "@townhawll/content/collections";
import { db } from "@townhawll/db";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { StorageValidationError } from "@townhawll/storage";

import {
  isSameOriginAvatarRequest,
  readAvatarFormData,
} from "@/lib/avatar-request";
import { getClientIp } from "@/lib/client-ip";
import { getCurrentSession } from "@/lib/current-user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie",
  "x-content-type-options": "nosniff",
};
const log = createLogger("web");
type Route = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Route) {
  const { id } = await params;
  const session = await getCurrentSession();
  if (new URL(request.url).searchParams.has("status")) {
    if (!session?.user.emailVerified)
      return failure("Collection unavailable.", 404);
    try {
      return Response.json(await readCollectionCoverProgress(db, session, id), {
        headers,
      });
    } catch {
      return failure("Collection unavailable.", 404);
    }
  }
  const object = await readCollectionCover(db, id, session);
  if (!object) return new Response(null, { status: 404, headers });
  return new Response(new Blob([Uint8Array.from(object.body)]), {
    headers: { ...headers, "content-type": object.contentType },
  });
}

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

async function changeCover(
  request: Request,
  { params }: Route,
  remove: boolean,
) {
  if (!isSameOriginAvatarRequest(request))
    return failure("This request is not allowed.", 403);
  const session = await getCurrentSession();
  let userId: string;
  try {
    userId = requireVerifiedUser(session).id;
  } catch {
    return failure(
      "Sign in with a verified account to change this cover.",
      401,
    );
  }
  try {
    const limits = await Promise.all([
      takeRateLimit({
        namespace: "collection-cover:user",
        signal: userId,
        limit: 20,
        windowSeconds: 3600,
      }),
      takeRateLimit({
        namespace: "collection-cover:ip",
        signal: getClientIp(request.headers),
        limit: 60,
        windowSeconds: 3600,
      }),
    ]);
    if (limits.some(({ allowed }) => !allowed))
      return failure("Too many cover changes. Try again later.", 429);
    const { id } = await params;
    if (remove)
      return Response.json(
        await removeCollectionCover(
          db,
          session,
          id,
          new URL(request.url).searchParams.has("cancel"),
        ),
        {
          headers,
        },
      );
    const image = (await readAvatarFormData(request)).get("image");
    if (!(image instanceof File))
      return failure("Choose an image to upload.", 400);
    const result = await replaceCollectionCover(db, session, {
      collectionId: id,
      bytes: new Uint8Array(await image.arrayBuffer()),
      claimedContentType: image.type,
    });
    scheduleMediaDispatch(db, [result.jobId], after, "COVER");
    return Response.json(result, { status: 202, headers });
  } catch (error) {
    if (error instanceof CommunityRestrictedError)
      return failure(error.message, 403);
    if (error instanceof CollectionOperationError)
      return failure("Collection unavailable.", 404);
    if (error instanceof StorageValidationError)
      return failure(error.message, 400);
    if (error instanceof CollectionCoverConflictError)
      return failure(error.message, 409);
    if (error instanceof Error && error.name === "ZodError")
      return failure("Invalid collection.", 400);
    log.error({
      event: "collection_cover_change_failed",
      error: serializeSafeError(error),
    });
    return failure("Could not change the cover. Try again.", 500);
  }
}

export async function POST(request: Request, context: Route) {
  return changeCover(request, context, false);
}

export async function DELETE(request: Request, context: Route) {
  return changeCover(request, context, true);
}

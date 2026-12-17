import { readFranchiseCover } from "@townhawll/content/franchise-covers";
import { db } from "@townhawll/db";
import { createLogger, serializeSafeError } from "@townhawll/observability";

export const runtime = "nodejs";
const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};
const logger = createLogger("web.franchise-covers");

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const object = await readFranchiseCover(db, (await params).id);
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

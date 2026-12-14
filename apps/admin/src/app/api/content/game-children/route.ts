import {
  GameChildError,
  runGameChildAdminCommand,
} from "@townhawll/content/game-child-admin";
import {
  createLogger,
  getOrCreateRequestId,
  serializeSafeError,
} from "@townhawll/observability";
import { getCurrentStaffState } from "@/lib/current-staff";
import { isSameAdminOrigin } from "@/lib/request-origin";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";

export const runtime = "nodejs";
const logger = createLogger("admin.game_children");
const errors: Record<GameChildError["code"], [number, string]> = {
  INVALID_INPUT: [400, "Check the entered game content fields."],
  INVALID_PARENT: [
    409,
    "This parent game is unavailable. Publication requires a published parent.",
  ],
  INVALID_MEMBERSHIP: [
    409,
    "An included item is no longer eligible. Review the edition contents.",
  ],
  NOT_FOUND: [404, "This item is unavailable."],
  CONFLICT: [
    409,
    "This item changed in another session. Reload the saved item before trying again.",
  ],
  INVALID_TRANSITION: [409, "This action is unavailable in the current state."],
  FORBIDDEN: [403, "You do not have permission for this action."],
};

async function body(request: Request) {
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    !request.body
  )
    throw new GameChildError("INVALID_INPUT");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        throw new GameChildError("INVALID_INPUT");
      }
      chunks.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new GameChildError("INVALID_INPUT");
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  const headers = { "cache-control": "no-store", "x-request-id": requestId };
  const fail = (status: number, code: string, error: string) =>
    Response.json({ ok: false, code, error }, { headers, status });
  try {
    if (!isSameAdminOrigin(request)) throw new GameChildError("FORBIDDEN");
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      return fail(401, "AUTH_REQUIRED", "Sign in to continue.");
    if (state.status !== "authorized") throw new GameChildError("FORBIDDEN");
    const { staff } = state;
    const data = await runGameChildAdminCommand(
      staff,
      await body(request),
      requestId,
    );
    return Response.json({ ok: true, data }, { headers });
  } catch (error) {
    if (error instanceof EditorialDraftError)
      return fail(
        error.code === "FORBIDDEN"
          ? 403
          : error.code === "NOT_FOUND"
            ? 404
            : error.code === "RATE_LIMITED"
              ? 429
              : error.code === "INVALID_INPUT"
                ? 400
                : 503,
        error.code,
        error.message,
      );
    if (error instanceof GameChildError) {
      const [status, message] = errors[error.code];
      return fail(status, error.code, message);
    }
    logger.error({
      event: "game_children.request_failed",
      requestId,
      errorType: serializeSafeError(error).type,
    });
    return fail(503, "UNAVAILABLE", "The request failed. Try again.");
  }
}

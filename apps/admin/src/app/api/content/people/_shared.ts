import {
  PermissionRequiredError,
  StaffRequiredError,
} from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { PeopleAdminError } from "@townhawll/content/people-admin";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { getCurrentStaffState } from "@/lib/current-staff";
import { isSameAdminOrigin } from "@/lib/request-origin";

const logger = createLogger("admin.people");

export async function peopleResponse(
  request: Request,
  run: (staff: StaffContext, requestId: string) => Promise<unknown>,
) {
  const requestId = getOrCreateRequestId(request.headers);
  const headers = { "cache-control": "no-store", "x-request-id": requestId };
  const failure = (
    status: number,
    code: string,
    error: string,
    personId?: string,
  ) =>
    Response.json(
      { ok: false, code, error, ...(personId && { personId }) },
      { status, headers },
    );
  try {
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      return failure(
        401,
        "AUTH_REQUIRED",
        "Sign in to manage catalogue people.",
      );
    if (
      state.status !== "authorized" ||
      (request.method === "POST" && !isSameAdminOrigin(request))
    )
      throw new PermissionRequiredError();
    return Response.json(
      { ok: true, data: await run(state.staff, requestId) },
      { headers },
    );
  } catch (error) {
    if (
      error instanceof PermissionRequiredError ||
      error instanceof StaffRequiredError
    )
      return failure(
        403,
        "FORBIDDEN",
        "You do not have permission for this action.",
      );
    if (error instanceof PeopleAdminError)
      return failure(
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "INVALID_INPUT"
            ? 400
            : error.code === "PROVIDER_UNAVAILABLE"
              ? 503
              : 409,
        error.code,
        error.message,
        error.personId,
      );
    if (error instanceof EditorialDraftError)
      return failure(
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "INVALID_INPUT"
            ? 400
            : error.code === "FORBIDDEN"
              ? 403
              : error.code === "MEDIA_PROCESSOR_UNAVAILABLE" ||
                  error.code === "MEDIA_DISCOVERY_UNAVAILABLE"
                ? 503
                : 409,
        error.code,
        error.message,
      );
    logger.error(
      {
        event: "people.request_failed",
        requestId,
        errorType: serializeSafeError(error).type,
      },
      "People request failed.",
    );
    return failure(
      503,
      "UNAVAILABLE",
      "The people request could not be completed.",
    );
  }
}

export function parsePeopleInput<T>(
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
  input: unknown,
) {
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new PeopleAdminError(
      "INVALID_INPUT",
      "Check the request values and try again.",
    );
  return parsed.data;
}

export async function readPeopleBody(request: Request) {
  const invalid = () =>
    new PeopleAdminError("INVALID_INPUT", "Provide a valid JSON request.");
  const kind = request.headers.get("content-type")?.split(";")[0]?.trim();
  if (kind !== "application/json" || !request.body) throw invalid();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 256 * 1024) {
        await reader.cancel();
        throw invalid();
      }
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw invalid();
    throw error;
  } finally {
    reader.releaseLock();
  }
}

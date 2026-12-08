import {
  PermissionRequiredError,
  StaffRequiredError,
} from "@townhawll/auth/permissions";
import {
  catalogueLookup,
  catalogueMutation,
  catalogueTitleId,
} from "@townhawll/content/catalogue-edit-contracts";
import { CatalogueEditError } from "@townhawll/content/catalogue-editor";
import { catalogueMediaMutation } from "@townhawll/content/catalogue-editor-media";
import { catalogueAdmin } from "@townhawll/content/catalogue-admin";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { getCurrentStaffState } from "@/lib/current-staff";

export const runtime = "nodejs";
type Context = { params: Promise<{ titleId: string }> };
const logger = createLogger("admin.catalogue");
const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;

async function respond(
  request: Request,
  context: Context,
  action: (
    staff: Extract<
      Awaited<ReturnType<typeof getCurrentStaffState>>,
      { status: "authorized" }
    >["staff"],
    titleId: string,
    requestId: string,
  ) => Promise<unknown>,
) {
  const requestId = getOrCreateRequestId(request.headers);
  const headers = { "cache-control": "no-store", "x-request-id": requestId };
  try {
    const state = await getCurrentStaffState();
    if (state.status === "unauthenticated")
      throw new EditorialDraftError("AUTH_REQUIRED");
    if (state.status !== "authorized") throw new PermissionRequiredError();
    const { titleId } = await context.params;
    if (!catalogueTitleId.safeParse(titleId).success)
      throw new EditorialDraftError("NOT_FOUND");
    return Response.json(
      { ok: true, data: await action(state.staff, titleId, requestId) },
      { headers },
    );
  } catch (error) {
    const reply = (
      status: number,
      code: string,
      message: string,
      blockers?: readonly string[],
      fieldPath?: readonly (string | number)[],
    ) =>
      Response.json(
        { ok: false, code, error: message, blockers, fieldPath },
        { status, headers },
      );
    if (
      error instanceof PermissionRequiredError ||
      error instanceof StaffRequiredError
    )
      return reply(
        403,
        "FORBIDDEN",
        "You do not have permission for this action.",
      );
    if (error instanceof CatalogueEditError)
      return reply(
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "INVALID_EDIT"
            ? 400
            : 409,
        error.code,
        error.message,
        error.blockers,
        error.fieldPath,
      );
    if (error instanceof EditorialDraftError)
      return reply(
        error.code === "AUTH_REQUIRED"
          ? 401
          : error.code === "FORBIDDEN"
            ? 403
            : error.code === "NOT_FOUND"
              ? 404
              : error.code === "INVALID_INPUT"
                ? 400
                : 409,
        error.code,
        error.message,
      );
    logger.error(
      {
        event: "catalogue.request_failed",
        requestId,
        errorType: serializeSafeError(error).type,
      },
      "Catalogue request failed.",
    );
    return reply(
      503,
      "UNAVAILABLE",
      "The catalogue request could not be completed.",
    );
  }
}

export function GET(request: Request, context: Context) {
  return respond(request, context, (staff, titleId) => {
    const params = new URL(request.url).searchParams;
    if (!params.size) return catalogueAdmin.read(staff, titleId);
    const query = catalogueLookup.safeParse(Object.fromEntries(params));
    if (!query.success) throw new EditorialDraftError("INVALID_INPUT");
    return catalogueAdmin.search(staff, titleId, query.data);
  });
}

async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new EditorialDraftError("INVALID_INPUT");
  const reader = request.body?.getReader();
  if (!reader) throw new EditorialDraftError("INVALID_INPUT");
  const bytes: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 1024 * 1024) {
        await reader.cancel();
        throw new EditorialDraftError("INVALID_INPUT");
      }
      bytes.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(bytes).toString("utf8")) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new EditorialDraftError("INVALID_INPUT");
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function POST(request: Request, context: Context) {
  return respond(request, context, async (staff, titleId, requestId) => {
    const destination = new URL(request.url);
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    // Next can normalize the URL hostname on loopback. The direct HTTP
    // authority still has to match the browser's exact origin and scheme.
    const localAuthority = host && loopbackHost.exec(host);
    const localOrigin =
      localAuthority &&
      loopbackHost.test(destination.hostname) &&
      (localAuthority[1] ?? "") === destination.port &&
      origin === `${destination.protocol}//${host}`;
    if (origin !== destination.origin && !localOrigin)
      throw new PermissionRequiredError();
    const input = await readBody(request);
    const isContent =
      typeof input === "object" &&
      input !== null &&
      "action" in input &&
      ["save", "approve", "publish", "unpublish", "delete", "restore"].some(
        (action) => action === input.action,
      );
    if (isContent) {
      const mutation = catalogueMutation.safeParse(input);
      if (!mutation.success) {
        const issue = mutation.error.issues[0];
        throw new CatalogueEditError(
          "INVALID_EDIT",
          issue?.message ?? "Check the values and try again.",
          undefined,
          issue?.path.map((part) =>
            typeof part === "symbol" ? part.toString() : part,
          ),
        );
      }
      return catalogueAdmin.mutate(staff, titleId, mutation.data, requestId);
    }
    const media = catalogueMediaMutation.safeParse(input);
    if (!media.success) throw new EditorialDraftError("INVALID_INPUT");
    return catalogueAdmin.media(staff, titleId, media.data, requestId);
  });
}

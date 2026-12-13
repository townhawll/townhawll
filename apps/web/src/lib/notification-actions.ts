"use server";

import {
  AccountUnavailableError,
  AuthenticationRequiredError,
  requireUser,
} from "@townhawll/auth/guards";
import { takeRateLimit } from "@townhawll/cache";
import { db } from "@townhawll/db";
import {
  clearNotifications,
  countUnreadNotifications,
  getNotificationPreferences,
  listNotifications,
  markNotificationsRead,
  updateNotificationPreferences,
  type NotificationListInput,
  type NotificationPreferencesUpdate,
} from "@townhawll/notifications";
import { createLogger } from "@townhawll/observability/logger";

import { getCurrentSession } from "@/lib/current-user";

const logger = createLogger("web.notifications");

async function withNotificationSession<T>(
  kind: "read" | "write",
  run: (
    session: NonNullable<Awaited<ReturnType<typeof getCurrentSession>>>,
  ) => Promise<T>,
) {
  try {
    const session = await getCurrentSession();
    if (!session)
      throw new AuthenticationRequiredError("Authentication is required.");
    const { id } = requireUser(session);
    const rate = await takeRateLimit({
      namespace: `notifications:${kind}`,
      signal: id,
      limit: kind === "read" ? 120 : 45,
      windowSeconds: 60,
    });
    if (!rate.allowed)
      return {
        ok: false,
        error: "Too many requests. Try again shortly.",
      } as const;
    return { ok: true, data: await run(session) } as const;
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to manage notifications." } as const;
    if (error instanceof AccountUnavailableError)
      return { ok: false, error: "This account is unavailable." } as const;
    if (error instanceof Error && error.name === "ZodError")
      return { ok: false, error: "Invalid notification request." } as const;
    logger.warn({ event: "notifications.request.failed", kind });
    return {
      ok: false,
      error: "Could not manage notifications. Try again.",
    } as const;
  }
}

export async function listNotificationsAction(
  input: NotificationListInput = {},
) {
  return withNotificationSession("read", (session) =>
    listNotifications(db, session, input),
  );
}

export async function countUnreadNotificationsAction() {
  return withNotificationSession("read", (session) =>
    countUnreadNotifications(db, session),
  );
}

export async function markNotificationsReadAction(ids: readonly string[]) {
  return withNotificationSession("write", (session) =>
    markNotificationsRead(db, session, ids),
  );
}

export async function clearNotificationsAction() {
  return withNotificationSession("write", (session) =>
    clearNotifications(db, session),
  );
}

export async function getNotificationPreferencesAction() {
  return withNotificationSession("read", (session) =>
    getNotificationPreferences(db, session),
  );
}

export async function updateNotificationPreferencesAction(
  input: NotificationPreferencesUpdate,
) {
  return withNotificationSession("write", (session) =>
    updateNotificationPreferences(db, session, input),
  );
}

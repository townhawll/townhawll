"use server";

import {
  AccountUnavailableError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
} from "@townhawll/auth/guards";
import { setUserFollow, UserFollowError } from "@townhawll/auth/user-following";
import { db } from "@townhawll/db";
import { createLogger } from "@townhawll/observability";
import {
  listProfileFollows,
  type ProfileFollowQuery,
} from "@townhawll/profile/following";
import { refresh } from "next/cache";

import { getCurrentSession } from "@/lib/current-user";

const log = createLogger("web");

export async function changeUserFollowAction(userId: string, enabled: boolean) {
  try {
    const result = await setUserFollow(db, await getCurrentSession(), {
      userId,
      enabled,
    });
    refresh();
    return { ok: true, following: result.following } as const;
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to follow profiles." } as const;
    if (error instanceof EmailVerificationRequiredError)
      return {
        ok: false,
        error: "Verify your email to follow profiles.",
      } as const;
    if (
      error instanceof UserFollowError ||
      error instanceof AccountUnavailableError
    )
      return { ok: false, error: error.message } as const;
    log.warn({ event: "user_follow_change_failed" });
    return {
      ok: false,
      error: "Could not update this follow. Try again.",
    } as const;
  }
}

export async function getProfileFollowsAction(input: ProfileFollowQuery) {
  try {
    const session = await getCurrentSession();
    const result = await listProfileFollows(db, input, session?.user.id);
    return result
      ? ({ ok: true, result } as const)
      : ({ ok: false, error: "This list is unavailable." } as const);
  } catch {
    log.warn({ event: "profile_follows_read_failed" });
    return {
      ok: false,
      error: "Could not load this list. Try again.",
    } as const;
  }
}

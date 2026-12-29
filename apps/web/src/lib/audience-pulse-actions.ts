"use server";

import {
  AccountUnavailableError,
  CommunityRestrictedError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
} from "@townhawll/auth/guards";
import {
  RatingOperationError,
  type AudiencePulse,
  type SetTitleRatingInput,
} from "@townhawll/content/audience-pulse";
import { refresh, revalidatePath } from "next/cache";

import { removeTitleRating, setTitleRating } from "./audience-pulse";

type RatingActionResult =
  { ok: true; pulse: AudiencePulse } | { ok: false; error: string };

async function updateRating(
  mutate: () => Promise<AudiencePulse>,
): Promise<RatingActionResult> {
  try {
    const pulse = await mutate();
    refresh();
    return { ok: true, pulse };
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to update your rating." };
    if (error instanceof EmailVerificationRequiredError)
      return { ok: false, error: "Verify your email to update your rating." };
    if (error instanceof CommunityRestrictedError)
      return { ok: false, error: error.message } as const;
    if (error instanceof AccountUnavailableError)
      return {
        ok: false,
        error: "Your account cannot make this rating change.",
      };
    if (error instanceof RatingOperationError)
      return { ok: false, error: error.message };
    return {
      ok: false,
      error: "Could not update your rating. Please try again.",
    };
  }
}

export async function setTitleRatingAction(input: SetTitleRatingInput) {
  return updateRating(async () => {
    const pulse = await setTitleRating(input);
    revalidatePath("/library");
    return pulse;
  });
}

export async function removeTitleRatingAction(
  titleId: string,
  seasonId?: string,
) {
  return updateRating(() => removeTitleRating(titleId, seasonId));
}

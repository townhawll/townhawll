"use server";

import {
  AccountUnavailableError,
  CommunityRestrictedError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
} from "@townhawll/auth/guards";
import {
  createTitleReview,
  deleteTitleReview,
  editTitleReview,
  revealTitleReview,
  ReviewOperationError,
  setReviewHelpfulVote,
  type ReviewHelpfulVoteInput,
  type TitleReviewInput,
} from "@townhawll/content/title-reviews";
import { db } from "@townhawll/db";
import { refresh, revalidatePath } from "next/cache";

import { getCurrentSession } from "@/lib/current-user";

type ReviewActionResult = { ok: true } | { ok: false; error: string };

async function mutateReview(
  mutation: () => Promise<void>,
): Promise<ReviewActionResult> {
  try {
    await mutation();
    refresh();
    return { ok: true };
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to manage your review." };
    if (error instanceof EmailVerificationRequiredError)
      return { ok: false, error: "Verify your email to manage your review." };
    if (error instanceof CommunityRestrictedError)
      return { ok: false, error: error.message };
    if (error instanceof AccountUnavailableError)
      return {
        ok: false,
        error: "Your account cannot make this review change.",
      };
    if (error instanceof ReviewOperationError)
      return { ok: false, error: error.message };
    if (error instanceof Error && error.name === "ZodError")
      return {
        ok: false,
        error: "Write a review between 1 and 1,000 characters.",
      };
    return {
      ok: false,
      error: "Could not save this change. Please try again.",
    };
  }
}

export async function postTitleReviewAction(input: TitleReviewInput) {
  return mutateReview(async () => {
    await createTitleReview(db, await getCurrentSession(), input);
    revalidatePath("/library");
  });
}

export async function editTitleReviewAction(input: TitleReviewInput) {
  return mutateReview(async () =>
    editTitleReview(db, await getCurrentSession(), input),
  );
}

export async function deleteTitleReviewAction(
  titleId: string,
  seasonId?: string,
) {
  return mutateReview(async () =>
    deleteTitleReview(db, await getCurrentSession(), titleId, seasonId),
  );
}

export async function revealTitleReviewAction(
  titleId: string,
  reviewId: string,
) {
  try {
    return {
      ok: true,
      text: await revealTitleReview(
        db,
        titleId,
        reviewId,
        await getCurrentSession(),
      ),
    } as const;
  } catch {
    return {
      ok: false,
      error: "Could not reveal this review. Please try again.",
    } as const;
  }
}

export async function setReviewHelpfulVoteAction(
  input: ReviewHelpfulVoteInput,
) {
  try {
    const state = await setReviewHelpfulVote(
      db,
      await getCurrentSession(),
      input,
    );
    refresh();
    return { ok: true, state } as const;
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to vote on this review." } as const;
    if (error instanceof EmailVerificationRequiredError)
      return {
        ok: false,
        error: "Verify your email to vote on this review.",
      } as const;
    if (error instanceof CommunityRestrictedError)
      return { ok: false, error: error.message } as const;
    if (error instanceof AccountUnavailableError)
      return {
        ok: false,
        error: "Your account cannot make this vote change.",
      } as const;
    return {
      ok: false,
      error:
        error instanceof ReviewOperationError
          ? error.message
          : "Could not save your vote. Please try again.",
    } as const;
  }
}

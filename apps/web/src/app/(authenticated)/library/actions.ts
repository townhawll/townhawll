"use server";

import {
  AccountUnavailableError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
} from "@townhawll/auth/guards";
import {
  LibraryOperationError,
  type SetGameOwnershipInput,
  type SetLibraryStatusInput,
  type TitleLibraryState,
} from "@townhawll/content/user-library";
import { revalidatePath } from "next/cache";

export type LibraryActionResult =
  { ok: true; state: TitleLibraryState } | { ok: false; error: string };

function mapLibraryActionError(error: unknown): string {
  if (error instanceof AuthenticationRequiredError) {
    return "Please sign in to update your library.";
  }
  if (
    error instanceof EmailVerificationRequiredError ||
    error instanceof AccountUnavailableError
  ) {
    return "Verify your email to track titles in your library.";
  }
  if (error instanceof LibraryOperationError) {
    return error.message;
  }
  return "Could not update your library right now. Please try again.";
}

export async function setLibraryStatusAction(
  input: SetLibraryStatusInput,
): Promise<LibraryActionResult> {
  try {
    const { setLibraryStatus } = await import("@/lib/library");
    const state = await setLibraryStatus(input);
    revalidatePath("/library");
    return { ok: true, state };
  } catch (error) {
    return { ok: false, error: mapLibraryActionError(error) };
  }
}

export async function setGameOwnershipAction(
  input: SetGameOwnershipInput,
): Promise<LibraryActionResult> {
  try {
    const { setGameOwnership } = await import("@/lib/library");
    const state = await setGameOwnership(input);
    revalidatePath("/library");
    return { ok: true, state };
  } catch (error) {
    return { ok: false, error: mapLibraryActionError(error) };
  }
}

export async function removeLibraryEntryAction(input: {
  canOwn: boolean;
  titleId: string;
}): Promise<LibraryActionResult> {
  try {
    const { setGameOwnership, setLibraryStatus } =
      await import("@/lib/library");
    let state = await setLibraryStatus({
      titleId: input.titleId,
      status: null,
    });
    if (input.canOwn && state.owned) {
      state = await setGameOwnership({ titleId: input.titleId, owned: false });
    }
    revalidatePath("/library");
    return { ok: true, state };
  } catch (error) {
    return { ok: false, error: mapLibraryActionError(error) };
  }
}

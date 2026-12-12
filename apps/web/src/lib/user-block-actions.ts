"use server";

import { setUserBlock, UserBlockError } from "@townhawll/auth/user-blocking";
import { db } from "@townhawll/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentSession } from "@/lib/current-user";

export async function changeUserBlockAction(userId: string, enabled: boolean) {
  const session = await getCurrentSession();
  if (!session?.user.emailVerified)
    return {
      error: "Sign in with a verified account to manage blocked accounts.",
    };

  try {
    await setUserBlock(db, session, { userId, enabled });
  } catch (error) {
    return {
      error:
        error instanceof UserBlockError
          ? error.message
          : "Could not update blocked accounts. Try again.",
    };
  }

  revalidatePath("/settings/blocked-accounts");
  revalidatePath("/u/[username]", "page");
  redirect(
    `/settings/blocked-accounts?updated=${enabled ? "blocked" : "unblocked"}`,
  );
}

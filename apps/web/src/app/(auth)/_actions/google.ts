"use server";

import { allowGoogleOAuthStart } from "@townhawll/auth/google";
import { getPostAuthDestination } from "@townhawll/auth/onboarding";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signIn } from "@/auth";
import { getClientIp } from "@/lib/client-ip";

export async function googleSignInAction(formData: FormData) {
  const value = formData.get("callbackUrl");
  const callbackUrl = typeof value === "string" ? value : null;

  let allowed = false;
  try {
    allowed = await allowGoogleOAuthStart(getClientIp(await headers()));
  } catch {
    redirect("/login?error=temporarily_unavailable");
  }

  if (!allowed) redirect("/login?error=rate_limited");
  // The onboarding route checks the new session before continuing.
  await signIn("google", {
    redirectTo: getPostAuthDestination(null, callbackUrl),
  });
}

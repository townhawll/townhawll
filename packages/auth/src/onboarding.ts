import { needsOnboarding } from "@townhawll/profile/onboarding";

import {
  DEFAULT_AUTHENTICATED_DESTINATION,
  getSafeCallbackUrl,
} from "./redirects.ts";

export function getOnboardedDestination(
  callbackUrl: string | null | undefined,
): string {
  const destination = getSafeCallbackUrl(callbackUrl);
  const path = destination.split(/[?#]/, 1)[0]?.replace(/\/$/, "");
  return path === "/onboarding" || path === "/login"
    ? DEFAULT_AUTHENTICATED_DESTINATION
    : destination;
}

export function getPostAuthDestination(
  completedAt: Date | null | undefined,
  callbackUrl: string | null | undefined,
): string {
  const destination = getOnboardedDestination(callbackUrl);

  if (!needsOnboarding(completedAt)) return destination;

  if (destination === DEFAULT_AUTHENTICATED_DESTINATION) return "/onboarding";
  const url = new URL("https://townhawll.invalid/onboarding");
  url.searchParams.set("callbackUrl", destination);
  return `${url.pathname}${url.search}`;
}

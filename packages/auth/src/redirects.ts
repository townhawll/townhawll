export const DEFAULT_AUTHENTICATED_DESTINATION = "/";

export function getSafeCallbackUrl(
  value: string | null | undefined,
  fallback = DEFAULT_AUTHENTICATED_DESTINATION,
): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return fallback;
  }

  try {
    const baseUrl = new URL("https://townhawll.invalid");
    const callbackUrl = new URL(value, baseUrl);
    return callbackUrl.origin === baseUrl.origin &&
      !callbackUrl.pathname.startsWith("//")
      ? `${callbackUrl.pathname}${callbackUrl.search}${callbackUrl.hash}`
      : fallback;
  } catch {
    return fallback;
  }
}

export function getLoginUrl(callbackUrl: string): string {
  const loginUrl = new URL("https://townhawll.invalid/login");
  loginUrl.searchParams.set("callbackUrl", getSafeCallbackUrl(callbackUrl));
  return `${loginUrl.pathname}${loginUrl.search}`;
}

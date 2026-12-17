import { expect, test } from "vitest";

import {
  getOnboardedDestination,
  getPostAuthDestination,
} from "./onboarding.ts";

test("incomplete accounts enter onboarding with a safe return URL", () => {
  expect(getPostAuthDestination(null, "/game/example?tab=reviews")).toBe(
    "/onboarding?callbackUrl=%2Fgame%2Fexample%3Ftab%3Dreviews",
  );
  expect(getPostAuthDestination(null, "https://evil.example")).toBe(
    "/onboarding",
  );
  expect(getPostAuthDestination(null, "/onboarding")).toBe("/onboarding");
});

test("completed accounts bypass onboarding and retain safe callbacks", () => {
  const completedAt = new Date();
  expect(getPostAuthDestination(completedAt, "/game/example")).toBe(
    "/game/example",
  );
  expect(getPostAuthDestination(completedAt, "/onboarding")).toBe("/");
  expect(getPostAuthDestination(completedAt, "//evil.example")).toBe("/");
  expect(getPostAuthDestination(completedAt, undefined)).toBe("/");
});

test("onboarding completion keeps explicit deep links and avoids auth loops", () => {
  expect(getOnboardedDestination("/settings/profile")).toBe(
    "/settings/profile",
  );
  expect(getOnboardedDestination("/library?status=PLAYING")).toBe(
    "/library?status=PLAYING",
  );
  expect(getOnboardedDestination("/onboarding/?callbackUrl=%2Flibrary")).toBe(
    "/",
  );
  expect(getOnboardedDestination("/login?callbackUrl=%2Flibrary")).toBe("/");
});

import { expect, test } from "vitest";

import {
  getAccountMenuLinks,
  getVisibleMobileBottomNavigation,
  getVisiblePrimaryNavigation,
  isNavItemActive,
  type PublicNavUser,
  type PublicPrimaryNavItem,
} from "./public-navigation";

const baseUser: PublicNavUser = {
  avatarUrl: null,
  displayName: "Alex Mercer",
  email: "alex@example.com",
  username: "alex",
};

test("hides all unimplemented primary desktop navigation items by default", () => {
  expect(getVisiblePrimaryNavigation(false)).toStrictEqual([]);
  expect(getVisiblePrimaryNavigation(true)).toStrictEqual([]);
});

test("exposes only enabled mobile bottom navigation destinations by default", () => {
  expect(
    getVisibleMobileBottomNavigation().map((item) => item.id),
  ).toStrictEqual(["home"]);
});

test("filters dropdown children by enabled state and authentication", () => {
  const customNav: readonly PublicPrimaryNavItem[] = [
    {
      enabled: true,
      href: "/games",
      id: "games",
      kind: "link",
      label: "Games",
    },
    {
      children: [
        {
          enabled: true,
          href: "/collections/discover",
          id: "collections-discover",
          label: "Discover",
        },
        {
          enabled: true,
          href: "/collections/my-collections",
          id: "collections-mine",
          label: "My Collections",
          requiresAuth: true,
        },
      ],
      enabled: true,
      id: "collections",
      kind: "dropdown",
      label: "Collections",
    },
  ];

  const loggedOut = getVisiblePrimaryNavigation(false, customNav);
  expect(loggedOut).toHaveLength(2);
  expect(
    loggedOut[1]?.kind === "dropdown"
      ? loggedOut[1].children.map((c) => c.id)
      : [],
  ).toStrictEqual(["collections-discover"]);

  const loggedIn = getVisiblePrimaryNavigation(true, customNav);
  expect(
    loggedIn[1]?.kind === "dropdown"
      ? loggedIn[1].children.map((c) => c.id)
      : [],
  ).toStrictEqual(["collections-discover", "collections-mine"]);
});

test("builds account menu links with profile when username is present", () => {
  expect(getAccountMenuLinks(baseUser).map((item) => item.href)).toStrictEqual([
    "/u/alex",
    "/settings/profile",
  ]);

  expect(
    getAccountMenuLinks({ ...baseUser, username: null }).map(
      (item) => item.href,
    ),
  ).toStrictEqual(["/settings/profile"]);
});

test("detects active routes accurately without marking Home active on other routes", () => {
  expect(isNavItemActive("/", "/")).toBe(true);
  expect(isNavItemActive("/login", "/")).toBe(false);
  expect(isNavItemActive("/u/alex", "/")).toBe(false);
  expect(isNavItemActive("/settings/profile", "/")).toBe(false);

  expect(isNavItemActive("/games", "/games")).toBe(true);
  expect(isNavItemActive("/games/elden-ring", "/games")).toBe(true);
  expect(isNavItemActive("/games-news", "/games")).toBe(false);
  expect(isNavItemActive("/u/alex/reviews", "/u/alex")).toBe(true);
});

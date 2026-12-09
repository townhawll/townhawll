import type { ContentFocus } from "@townhawll/profile";

export interface PublicNavUser {
  avatarUrl: string | null;
  contentFocus?: ContentFocus | null;
  displayName: string;
  email: string;
  username: string | null;
}

export interface PublicNavLink {
  enabled: boolean;
  exact?: boolean;
  href: string;
  id: string;
  label: string;
  requiresAuth?: boolean;
}

export interface PublicNavDropdown {
  children: readonly PublicNavLink[];
  enabled: boolean;
  id: string;
  label: string;
}

export type PublicDiscoveryTileId =
  "browse" | "genres" | "categories" | "franchises";

export interface PublicDiscoveryTile {
  enabled: boolean;
  exact?: boolean;
  featured?: boolean;
  href: string;
  id: PublicDiscoveryTileId;
  label: string;
  requiresAuth?: boolean;
}

export interface PublicNavDiscoveryMenu {
  children: readonly PublicDiscoveryTile[];
  enabled: boolean;
  id: string;
  label: string;
}

export type PublicPrimaryNavItem =
  | ({ kind: "link" } & PublicNavLink)
  | ({ kind: "dropdown" } & PublicNavDropdown)
  | ({ kind: "discovery" } & PublicNavDiscoveryMenu);

export interface PublicNavAction {
  enabled: boolean;
  href?: string;
  id: string;
  label: string;
}

export const PUBLIC_DISCOVERY_DESTINATIONS: readonly PublicDiscoveryTile[] = [
  {
    enabled: true,
    exact: true,
    featured: true,
    href: "/browse",
    id: "browse",
    label: "Browse All",
  },
  {
    enabled: true,
    href: "/browse/genres",
    id: "genres",
    label: "Genres",
  },
  {
    enabled: true,
    href: "/browse/categories",
    id: "categories",
    label: "Categories",
  },
  {
    enabled: true,
    href: "/franchises",
    id: "franchises",
    label: "Franchises",
  },
] as const;

export const PUBLIC_PRIMARY_NAVIGATION: readonly PublicPrimaryNavItem[] = [
  {
    enabled: false,
    href: "/games",
    id: "games",
    kind: "link",
    label: "Games",
  },
  {
    enabled: false,
    href: "/screen",
    id: "screen",
    kind: "link",
    label: "Screen",
  },
  {
    children: PUBLIC_DISCOVERY_DESTINATIONS,
    enabled: true,
    id: "browse",
    kind: "discovery",
    label: "Browse",
  },
  {
    children: [
      {
        enabled: false,
        href: "/collections/discover",
        id: "collections-discover",
        label: "Discover",
      },
      {
        enabled: false,
        href: "/collections/all",
        id: "collections-all",
        label: "All Collections",
      },
      {
        enabled: false,
        href: "/collections/my-collections",
        id: "collections-mine",
        label: "My Collections",
        requiresAuth: true,
      },
    ],
    enabled: false,
    id: "collections",
    kind: "dropdown",
    label: "Collections",
  },
  {
    enabled: false,
    href: "/tools",
    id: "tools",
    kind: "link",
    label: "Tools",
  },
] as const;

export const PUBLIC_NAV_ACTIONS = {
  aiAssistant: {
    enabled: false,
    id: "ai-assistant",
    label: "AI Assistant",
  },
  notifications: {
    enabled: false,
    id: "notifications",
    label: "Notifications",
  },
  search: {
    enabled: true,
    href: "/search",
    id: "search",
    label: "Search",
  },
  signIn: {
    enabled: true,
    href: "/login",
    id: "sign-in",
    label: "Sign In",
  },
  signUp: {
    enabled: true,
    href: "/signup",
    id: "sign-up",
    label: "Sign Up",
  },
} as const satisfies Record<string, PublicNavAction>;

export const PUBLIC_MOBILE_BOTTOM_NAVIGATION: readonly PublicNavLink[] = [
  {
    enabled: true,
    exact: true,
    href: "/",
    id: "home",
    label: "Home",
  },
  {
    enabled: false,
    href: "/games",
    id: "games",
    label: "Games",
  },
  {
    enabled: false,
    href: "/screen",
    id: "screen",
    label: "Screen",
  },
  {
    enabled: true,
    href: "/browse",
    id: "browse",
    label: "Browse",
  },
] as const;

export function getVisiblePrimaryNavigation(
  isAuthenticated: boolean,
  items: readonly PublicPrimaryNavItem[] = PUBLIC_PRIMARY_NAVIGATION,
): PublicPrimaryNavItem[] {
  return items.flatMap<PublicPrimaryNavItem>((item) => {
    if (!item.enabled) return [];

    if (item.kind === "link") {
      if (item.requiresAuth && !isAuthenticated) return [];
      return [item];
    }

    if (item.kind === "discovery") {
      const visibleChildren = item.children.filter(
        (child) => child.enabled && (!child.requiresAuth || isAuthenticated),
      );
      if (visibleChildren.length === 0) return [];
      return [{ ...item, children: visibleChildren }];
    }

    const visibleChildren = item.children.filter(
      (child) => child.enabled && (!child.requiresAuth || isAuthenticated),
    );
    if (visibleChildren.length === 0) return [];

    return [{ ...item, children: visibleChildren }];
  });
}

export function getVisibleMobileBottomNavigation(
  items: readonly PublicNavLink[] = PUBLIC_MOBILE_BOTTOM_NAVIGATION,
): PublicNavLink[] {
  return items.filter((item) => item.enabled);
}

export function getVisibleDiscoveryDestinations(
  isAuthenticated = false,
  items: readonly PublicDiscoveryTile[] = PUBLIC_DISCOVERY_DESTINATIONS,
): PublicDiscoveryTile[] {
  return items.filter(
    (item) => item.enabled && (!item.requiresAuth || isAuthenticated),
  );
}

export function isDiscoveryPathActive(
  pathname: string,
  items: readonly PublicDiscoveryTile[] = PUBLIC_DISCOVERY_DESTINATIONS,
): boolean {
  return items.some(
    (item) => item.enabled && isNavItemActive(pathname, item.href, item.exact),
  );
}

export function getAccountMenuLinks(
  user: PublicNavUser,
  extraLinks: readonly PublicNavLink[] = [
    {
      enabled: true,
      href: "/library",
      id: "library",
      label: "My Library",
      requiresAuth: true,
    },
    {
      enabled: false,
      href: "/collections/my-collections",
      id: "my-collections",
      label: "My Collections",
      requiresAuth: true,
    },
  ],
): PublicNavLink[] {
  const links: PublicNavLink[] = [];

  if (user.username) {
    links.push({
      enabled: true,
      href: `/u/${user.username}`,
      id: "profile",
      label: "View Profile",
      requiresAuth: true,
    });
  }

  for (const link of extraLinks) {
    if (link.enabled) {
      links.push(link);
    }
  }

  links.push({
    enabled: true,
    href: "/settings/profile",
    id: "settings",
    label: "Settings",
    requiresAuth: true,
  });

  return links;
}

export function isNavItemActive(
  pathname: string,
  href: string,
  exact = false,
): boolean {
  if (href === "/" || exact) {
    return pathname === href;
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

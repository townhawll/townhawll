import { PERMISSION, type Permission } from "@townhawll/auth/permissions";
import {
  Activity,
  Flag,
  FolderOpen,
  LayoutDashboard,
  Library,
  Network,
  ListPlus,
  ScrollText,
  Shield,
  Tags,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type AdminNavigationRequirement =
  | { mode: "all"; permissions: readonly Permission[] }
  | { mode: "any"; permissions: readonly Permission[] };

export type AdminNavigationGroup =
  "Overview" | "Content Management" | "Community" | "System";

export interface AdminNavigationItem {
  group: AdminNavigationGroup;
  href: string;
  icon: LucideIcon;
  label: string;
  requirement?: AdminNavigationRequirement;
}

export interface AdminNavigationSection {
  group: AdminNavigationGroup;
  items: AdminNavigationItem[];
}

export const ADMIN_NAVIGATION_GROUPS = [
  "Overview",
  "Content Management",
  "Community",
  "System",
] as const satisfies readonly AdminNavigationGroup[];

export const ADMIN_NAVIGATION = [
  {
    group: "Overview",
    href: "/dashboard",
    icon: LayoutDashboard,
    label: "Dashboard",
  },
  {
    group: "Content Management",
    href: "/content/catalogue",
    icon: Library,
    label: "Catalogue Library",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_READ] },
  },
  {
    group: "Content Management",
    href: "/content/new",
    icon: ListPlus,
    label: "Import Content",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_CREATE] },
  },
  {
    group: "Content Management",
    href: "/content/franchises",
    icon: Network,
    label: "Franchises",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_READ] },
  },
  {
    group: "Content Management",
    href: "/content/people",
    icon: UserRound,
    label: "People",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_READ] },
  },
  {
    group: "Content Management",
    href: "/content/collections",
    icon: FolderOpen,
    label: "Editorial Collections",
    requirement: { mode: "all", permissions: [PERMISSION.EDITORIAL_MANAGE] },
  },
  {
    group: "Content Management",
    href: "/content/taxonomy",
    icon: Tags,
    label: "Taxonomy Management",
    requirement: { mode: "all", permissions: [PERMISSION.TAXONOMY_READ] },
  },
  {
    group: "Community",
    href: "/moderation/reports",
    icon: Flag,
    label: "Reports",
    requirement: { mode: "all", permissions: [PERMISSION.MODERATION_READ] },
  },
  {
    group: "Community",
    href: "/moderation/history",
    icon: Shield,
    label: "Enforcement History",
    requirement: { mode: "all", permissions: [PERMISSION.MODERATION_READ] },
  },
  {
    group: "System",
    href: "/operations/jobs",
    icon: Activity,
    label: "Catalogue Operations",
    requirement: { mode: "all", permissions: [PERMISSION.OPERATIONS_READ] },
  },
  {
    group: "System",
    href: "/system/staff",
    icon: UsersRound,
    label: "Staff & Roles",
    requirement: { mode: "all", permissions: [PERMISSION.STAFF_READ] },
  },
  {
    group: "System",
    href: "/system/audit",
    icon: ScrollText,
    label: "Activity & Audit",
    requirement: { mode: "all", permissions: [PERMISSION.AUDIT_READ] },
  },
] as const satisfies readonly AdminNavigationItem[];

export function canAccessAdminNavigationItem(
  item: AdminNavigationItem,
  effectivePermissions: ReadonlySet<Permission>,
): boolean {
  if (!item.requirement) return true;

  const matches = item.requirement.permissions.map((permission) =>
    effectivePermissions.has(permission),
  );
  return item.requirement.mode === "all"
    ? matches.every(Boolean)
    : matches.some(Boolean);
}

export function getVisibleAdminNavigation(
  effectivePermissions: ReadonlySet<Permission>,
  items: readonly AdminNavigationItem[] = ADMIN_NAVIGATION,
): AdminNavigationItem[] {
  return items.filter((item) =>
    canAccessAdminNavigationItem(item, effectivePermissions),
  );
}

export function getVisibleAdminNavigationSections(
  effectivePermissions: ReadonlySet<Permission>,
  items: readonly AdminNavigationItem[] = ADMIN_NAVIGATION,
): AdminNavigationSection[] {
  const visible = getVisibleAdminNavigation(effectivePermissions, items);
  const grouped = new Map<AdminNavigationGroup, AdminNavigationItem[]>();

  for (const item of visible) {
    const existing = grouped.get(item.group);
    if (existing) {
      existing.push(item);
    } else {
      grouped.set(item.group, [item]);
    }
  }

  return ADMIN_NAVIGATION_GROUPS.flatMap((group) => {
    const groupItems = grouped.get(group);
    return groupItems && groupItems.length > 0
      ? [{ group, items: groupItems }]
      : [];
  });
}

import { PERMISSION, type Permission } from "@townhawll/auth/permissions";
import {
  Library,
  FolderOpen,
  LayoutDashboard,
  ListPlus,
  Tags,
  ScrollText,
  Activity,
  UsersRound,
  Flag,
  Shield,
  type LucideIcon,
} from "lucide-react";

export type AdminNavigationRequirement =
  | { mode: "all"; permissions: readonly Permission[] }
  | { mode: "any"; permissions: readonly Permission[] };

export interface AdminNavigationItem {
  group: string;
  href: string;
  icon: LucideIcon;
  label: string;
  requirement?: AdminNavigationRequirement;
}

export const ADMIN_NAVIGATION = [
  {
    group: "Workspace",
    href: "/dashboard",
    icon: LayoutDashboard,
    label: "Dashboard",
  },
  {
    group: "Catalogue",
    href: "/content/catalogue",
    icon: Library,
    label: "Catalogue Library",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_READ] },
  },
  {
    group: "Catalogue",
    href: "/content/collections",
    icon: FolderOpen,
    label: "Editorial collections",
    requirement: { mode: "all", permissions: [PERMISSION.EDITORIAL_MANAGE] },
  },
  {
    group: "Content",
    href: "/content/new",
    icon: ListPlus,
    label: "Import Content",
    requirement: { mode: "all", permissions: [PERMISSION.CONTENT_CREATE] },
  },
  {
    group: "Catalogue",
    href: "/content/taxonomy",
    icon: Tags,
    label: "Taxonomy Management",
    requirement: { mode: "all", permissions: [PERMISSION.TAXONOMY_READ] },
  },
  {
    group: "Operations",
    href: "/operations/jobs",
    icon: Activity,
    label: "Catalogue operations",
    requirement: { mode: "all", permissions: [PERMISSION.OPERATIONS_READ] },
  },
  {
    group: "Moderation",
    href: "/moderation/reports",
    icon: Flag,
    label: "Reports",
    requirement: { mode: "all", permissions: [PERMISSION.MODERATION_READ] },
  },
  {
    group: "Moderation",
    href: "/moderation/history",
    icon: Shield,
    label: "Enforcement History",
    requirement: { mode: "all", permissions: [PERMISSION.MODERATION_READ] },
  },
  {
    group: "System",
    href: "/system/staff",
    icon: UsersRound,
    label: "Staff & roles",
    requirement: { mode: "all", permissions: [PERMISSION.STAFF_READ] },
  },
  {
    group: "System",
    href: "/system/audit",
    icon: ScrollText,
    label: "Activity & audit",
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

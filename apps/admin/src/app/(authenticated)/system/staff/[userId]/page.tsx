import { moderationAdmin } from "@townhawll/content/moderation-admin";
import { AccountModeration } from "../../../moderation/_components/enforcement";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listActivity } from "@townhawll/audit/activity";
import { appendAuditEvent } from "@townhawll/audit/server";
import {
  ALL_STAFF_ROLES,
  getEffectivePermissions,
  PERMISSION,
  ROLE_PERMISSIONS,
} from "@townhawll/auth/permissions";
import { createStaffAdministration } from "@townhawll/auth/staff-administration";
import {
  canAssignRole,
  canManageStaff,
} from "@townhawll/auth/staff-management";
import { Badge, Button } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";
import { getStaffRoleLabel } from "@/lib/staff-display";
import { saveStaffRoles } from "../actions";

const path = "/system/staff";
export const metadata = { title: "Staff account | TownHawll Admin" };
const descriptions = {
  CONTENT_EDITOR: "Imports, edits, reviews and publishes catalogue content.",
  MODERATOR: "Reviews reports and applies community moderation actions.",
  ADMIN: "Manages catalogue, moderation and basic staff access.",
  TECHNICAL_ADMIN:
    "Monitors jobs and integrations and manages scoped service controls.",
  OWNER:
    "Manages all administrative functions, including privileged staff and ownership.",
};
const messages: Record<string, string> = {
  updated: "Staff roles saved.",
  unchanged: "The assigned roles are already up to date.",
  conflict:
    "The assigned roles changed. Review the current selection before saving again.",
  "last-owner": "At least one active, verified Owner must remain.",
  forbidden: "You do not have permission to make this role change.",
  invalid: "Confirm the role changes before saving.",
  ineligible: "New roles require an active, verified account.",
  missing: "This account could not be found.",
  error: "The role change could not be saved. Try again.",
};

export default async function StaffDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.STAFF_READ, path);
  const { userId } = await params;
  const { notice } = await searchParams;
  const service = await createStaffAdministration(appendAuditEvent);
  const user = await service.read(staff, userId);
  if (!user) notFound();
  const moderation = staff.permissions.has(PERMISSION.MODERATION_READ)
    ? await moderationAdmin.account(staff, userId)
    : null;
  const assigned = user.staffRoleAssignments.map(({ role }) => role);
  const effective = getEffectivePermissions(assigned);
  const canEdit =
    canManageStaff(staff.roles, assigned) &&
    staff.permissions.has(
      assigned.length ? PERMISSION.STAFF_UPDATE : PERMISSION.STAFF_INVITE,
    );
  const eligible =
    (moderation?.status ?? user.status) === "ACTIVE" && !!user.emailVerified;
  const choices = ALL_STAFF_ROLES.filter(
    (role) =>
      assigned.includes(role) ||
      (eligible && canAssignRole(staff.roles, assigned, role)),
  );
  const history = staff.permissions.has(PERMISSION.AUDIT_READ)
    ? await listActivity(
        staff,
        { targetType: "staffUser", targetId: user.id },
        "recent",
      )
    : null;
  const message =
    typeof notice === "string" && Object.hasOwn(messages, notice)
      ? messages[notice]
      : undefined;
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link
        href={path}
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to staff
      </Link>
      <header className="space-y-2">
        <h1 className="break-words text-2xl font-semibold tracking-tight">
          {user.name ?? user.profile?.username ?? user.email}
        </h1>
        <p className="break-all text-sm text-foreground-secondary">
          {user.email}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {assigned.map((role) => (
            <Badge key={role}>{getStaffRoleLabel(role)}</Badge>
          ))}
          {!assigned.length && <Badge>Verified user</Badge>}
          {!eligible && <Badge>Staff sign-in unavailable</Badge>}
        </div>
      </header>
      {message && (
        <p
          role="status"
          className="rounded-lg border border-border-default p-3 text-sm"
        >
          {message}
        </p>
      )}
      {canEdit && choices.length > 0 && (
        <form
          action={saveStaffRoles}
          className="space-y-4 rounded-lg border border-border-default bg-surface-1 p-4"
        >
          <input type="hidden" name="userId" value={user.id} />
          {assigned.map((role) => (
            <input type="hidden" key={role} name="expectedRole" value={role} />
          ))}
          <fieldset className="space-y-2">
            <legend className="mb-2 font-semibold">
              {assigned.length ? "Assigned roles" : "Grant staff access"}
            </legend>
            {choices.map((role) => (
              <label
                key={role}
                className="flex items-start gap-3 rounded-md border border-border-default p-2.5"
              >
                <input
                  type="checkbox"
                  name="role"
                  value={role}
                  defaultChecked={assigned.includes(role)}
                  className="mt-1"
                />
                <span className="text-sm">
                  <span className="font-medium">{getStaffRoleLabel(role)}</span>
                  <span className="block text-foreground-secondary">
                    {descriptions[role]}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-foreground-secondary">
            Clearing every role revokes admin access. The user keeps their
            TownHawll account.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input name="confirmed" type="checkbox" value="yes" required />
            Confirm the role changes
          </label>
          <Button type="submit">Save roles</Button>
        </form>
      )}
      <section className="space-y-3 rounded-lg border border-border-default p-4">
        <h2 className="font-semibold">Permissions</h2>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Effective access · {effective.size} permissions
          </summary>
          <p className="mt-2 break-words text-foreground-secondary">
            {[...effective].sort().join(", ") || "No staff permissions."}
          </p>
        </details>
        {ALL_STAFF_ROLES.map((role) => (
          <details key={role} className="text-sm">
            <summary className="cursor-pointer font-medium">
              {getStaffRoleLabel(role)} · {ROLE_PERMISSIONS[role].length}{" "}
              permissions
            </summary>
            <p className="mt-2 text-foreground-secondary">
              {descriptions[role]}
            </p>
            <p className="mt-1 break-words text-foreground-secondary">
              {[...ROLE_PERMISSIONS[role]].sort().join(", ")}
            </p>
          </details>
        ))}
      </section>
      {moderation && <AccountModeration account={moderation} staff={staff} />}
      {history && (
        <section className="space-y-2 rounded-lg border border-border-default p-4">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-semibold">Role history</h2>
            <Link
              href={`/system/audit?targetType=staffUser&targetId=${user.id}`}
              className="text-sm hover:underline"
            >
              View audit history
            </Link>
          </div>
          {history.events.length ? (
            <ul className="space-y-2 text-sm">
              {history.events.map((event) => (
                <li key={event.id}>
                  <Link
                    href={`/system/audit/${event.id}`}
                    className="hover:underline"
                  >
                    {event.action}
                  </Link>
                  <span className="ml-2 text-foreground-secondary">
                    {event.result.toLowerCase()} ·{" "}
                    {event.actor.name ?? event.actorId} ·{" "}
                    {event.createdAt
                      .toISOString()
                      .slice(0, 16)
                      .replace("T", " ")}{" "}
                    UTC
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground-secondary">
              No role changes recorded.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

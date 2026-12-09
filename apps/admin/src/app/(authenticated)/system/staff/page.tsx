import Link from "next/link";
import { appendAuditEvent } from "@townhawll/audit/server";
import { ALL_STAFF_ROLES, PERMISSION } from "@townhawll/auth/permissions";
import { createStaffAdministration } from "@townhawll/auth/staff-administration";
import { Badge, Button, Input } from "@townhawll/ui";
import { FilterSelect } from "@/components/filter-select";
import { requireCurrentPermission } from "@/lib/current-staff";
import { getStaffRoleLabel } from "@/lib/staff-display";

const path = "/system/staff";
export const metadata = { title: "Staff & roles | TownHawll Admin" };

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.STAFF_READ, path);
  const params = await searchParams;
  const canGrant = staff.permissions.has(PERMISSION.STAFF_INVITE);
  if (params.view === "users")
    await requireCurrentPermission(PERMISSION.STAFF_INVITE, path);
  const service = await createStaffAdministration(appendAuditEvent);
  const { users, query, total, page, pages } = await service.list(
    staff,
    params,
  );
  const searchingUsers = query.view === "users";
  function resultsHref(next: number) {
    const search = new URLSearchParams({
      view: query.view,
      page: String(next),
    });
    if (query.q) search.set("q", query.q);
    if (query.role && !searchingUsers) search.set("role", query.role);
    return `${path}?${search}`;
  }
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          Staff &amp; roles
        </h1>
      </header>
      <nav aria-label="Staff views" className="flex flex-wrap gap-2 text-sm">
        <Link
          aria-current={!searchingUsers ? "page" : undefined}
          className="rounded-md border border-border-default px-3 py-2 hover:bg-surface-2 aria-[current=page]:bg-surface-2"
          href={path}
        >
          Staff directory
        </Link>
        {canGrant && (
          <Link
            aria-current={searchingUsers ? "page" : undefined}
            className="rounded-md border border-border-default px-3 py-2 hover:bg-surface-2 aria-[current=page]:bg-surface-2"
            href={`${path}?view=users`}
          >
            Grant staff access
          </Link>
        )}
      </nav>
      {params.notice === "revoked" && (
        <p
          role="status"
          className="rounded-lg border border-border-default p-3 text-sm"
        >
          Staff access revoked.
        </p>
      )}
      <form
        action={path}
        className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(10rem,1fr)_auto]"
      >
        <input type="hidden" name="view" value={query.view} />
        <label className="grid gap-1.5 text-sm">
          {searchingUsers ? "Search verified users" : "Search staff"}
          <Input
            name="q"
            type="search"
            defaultValue={query.q}
            placeholder="Name, email or username"
            maxLength={100}
          />
        </label>
        {!searchingUsers && (
          <FilterSelect
            label="Role"
            name="role"
            defaultValue={query.role}
            options={[
              { value: "", label: "All roles" },
              ...ALL_STAFF_ROLES.map((role) => ({
                value: role,
                label: getStaffRoleLabel(role),
              })),
            ]}
          />
        )}
        <Button type="submit" className="justify-self-start">
          Search
        </Button>
      </form>
      {users.length ? (
        <ul className="divide-y divide-border-default rounded-lg border border-border-default">
          {users.map((user) => (
            <li
              key={user.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="min-w-0">
                <Link
                  href={`${path}/${user.id}`}
                  className="break-words font-medium hover:underline"
                >
                  {user.name ?? user.profile?.username ?? user.email}
                </Link>
                {user.name || user.profile?.username ? (
                  <p className="break-all text-foreground-secondary">
                    {user.email}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {user.staffRoleAssignments.map(({ role }) => (
                  <Badge key={role}>{getStaffRoleLabel(role)}</Badge>
                ))}
                {user.status !== "ACTIVE" && (
                  <Badge>{user.status.toLowerCase()}</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-border-default p-8 text-center text-sm text-foreground-secondary">
          {searchingUsers && query.q.length < 2
            ? "Enter at least two characters to find an active, verified account."
            : "No users match your search."}
        </p>
      )}
      {total > 0 && (
        <nav
          aria-label="Staff result pages"
          className="flex flex-wrap justify-between gap-3 text-sm"
        >
          <p className="text-foreground-secondary">
            {total} {total === 1 ? "user" : "users"} · Page {page} of {pages}
          </p>
          <div className="flex gap-4">
            {page > 1 && (
              <Link href={resultsHref(page - 1)} className="hover:underline">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={resultsHref(page + 1)} className="hover:underline">
                Next
              </Link>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}

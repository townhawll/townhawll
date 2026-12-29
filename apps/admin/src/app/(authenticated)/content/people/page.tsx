import Link from "next/link";
import Form from "next/form";
import { redirect } from "next/navigation";
import { PERMISSION } from "@townhawll/auth/permissions";
import { peopleAdmin } from "@townhawll/content/people-admin";
import { peopleListQuery } from "@townhawll/content/people-contracts";
import { Avatar, Badge, Button, Input } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";
import { FilterSelect } from "@/components/filter-select";
import { PeopleAddButton } from "@/components/people/people-add-dialog";
import { PeopleRowActions } from "@/components/people/people-row-actions";

const path = "/content/people";
export const metadata = { title: "People | TownHawll Admin" };

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_READ, path);
  const raw = await searchParams;
  const parsed = peopleListQuery.safeParse({
    q: single(raw.q) || undefined,
    status: single(raw.status) || undefined,
    provider: single(raw.provider) || undefined,
    creditType: single(raw.creditType) || undefined,
    portrait: single(raw.portrait) || undefined,
    sort: single(raw.sort) || undefined,
    page: single(raw.page) || undefined,
    pageSize: single(raw.pageSize) || undefined,
  });
  const filters = parsed.success ? parsed.data : peopleListQuery.parse({});
  const result = await peopleAdmin.list(staff, filters);
  const canCreate = staff.permissions.has(PERMISSION.CONTENT_CREATE);
  const canDelete = staff.permissions.has(PERMISSION.CONTENT_DELETE);
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));

  function href(page: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filters, page })) {
      if (value === undefined || value === "") continue;
      if (key === "status" && value === "active") continue;
      if (key === "sort" && value === "name") continue;
      if (key === "page" && value === 1) continue;
      if (key === "pageSize" && value === 25) continue;
      params.set(key, String(value));
    }
    const qs = params.toString();
    return qs ? `${path}?${qs}` : path;
  }
  if (result.page > totalPages) redirect(href(totalPages));

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">People</h1>
          <p className="text-xs text-foreground-secondary">
            {result.total.toLocaleString("en")}{" "}
            {result.total === 1 ? "person" : "people"}
          </p>
        </div>
        {canCreate && <PeopleAddButton />}
      </div>

      <Form
        action={path}
        key={JSON.stringify(filters)}
        className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <label className="grid gap-1.5 text-sm sm:col-span-2">
          Search people
          <Input
            type="search"
            name="q"
            maxLength={120}
            placeholder="Name or alias"
            defaultValue={filters.q ?? ""}
          />
        </label>
        <FilterSelect
          name="status"
          label="Status"
          defaultValue={filters.status}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
            { value: "all", label: "All" },
          ]}
        />
        <FilterSelect
          name="provider"
          label="Provider"
          defaultValue={filters.provider ?? ""}
          options={[
            { value: "", label: "All providers" },
            { value: "TMDB", label: "TMDB" },
            { value: "unmapped", label: "Manual / unmapped" },
          ]}
        />
        <FilterSelect
          name="creditType"
          label="Role"
          defaultValue={filters.creditType ?? ""}
          options={[
            { value: "", label: "All roles" },
            { value: "CAST", label: "Cast" },
            { value: "CREW", label: "Crew" },
            { value: "CREATOR", label: "Creator" },
          ]}
        />
        <FilterSelect
          name="portrait"
          label="Portrait"
          defaultValue={filters.portrait ?? ""}
          options={[
            { value: "", label: "All portraits" },
            { value: "present", label: "Has portrait" },
            { value: "missing", label: "Missing portrait" },
          ]}
        />
        <FilterSelect
          name="sort"
          label="Sort"
          defaultValue={filters.sort}
          options={[
            { value: "name", label: "Name (A–Z)" },
            { value: "name-desc", label: "Name (Z–A)" },
            { value: "updated", label: "Recently updated" },
          ]}
        />
        <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-5 lg:justify-end">
          <Link
            href={path}
            className="rounded-sm px-2.5 py-1.5 text-xs text-foreground-secondary hover:text-foreground-primary"
          >
            Reset
          </Link>
          <Button type="submit" variant="secondary" size="sm">
            Apply filters
          </Button>
        </div>
      </Form>

      {result.items.length === 0 ? (
        <div className="rounded-lg border border-border-default bg-surface-1 px-4 py-10 text-center text-sm text-foreground-secondary">
          No people match the current filters.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border-default bg-surface-1">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border-subtle text-xs text-foreground-secondary">
              <tr>
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">
                  Aliases
                </th>
                <th className="px-4 py-2.5 font-medium">Credits</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">
                  Status
                </th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {result.items.map((person) => (
                <tr key={person.id} className="hover:bg-surface-2/40">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/content/people/${person.id}`}
                      className="flex min-w-0 items-center gap-3 hover:underline"
                    >
                      <Avatar
                        alt=""
                        fallback={person.name}
                        src={person.portraitUrl}
                        className="size-9 shrink-0"
                      />
                      <span className="truncate font-medium">
                        {person.name}
                      </span>
                    </Link>
                  </td>
                  <td className="hidden max-w-xs truncate px-4 py-2.5 text-xs text-foreground-secondary md:table-cell">
                    {person.aliases.length > 0
                      ? person.aliases.slice(0, 3).join(", ") +
                        (person.aliases.length > 3
                          ? ` +${person.aliases.length - 3}`
                          : "")
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-xs tabular-nums text-foreground-secondary">
                    {person.creditCount.toLocaleString("en")}
                  </td>
                  <td className="hidden px-4 py-2.5 sm:table-cell">
                    <div className="flex flex-wrap gap-1.5">
                      {person.archivedAt ? (
                        <Badge variant="neutral">Archived</Badge>
                      ) : (
                        <Badge variant="success">Active</Badge>
                      )}
                      {person.mappings.length > 0 ? (
                        person.mappings.map((mapping) => (
                          <Badge
                            key={`${mapping.provider}:${mapping.providerPersonId}`}
                            variant="neutral"
                          >
                            {mapping.provider} #{mapping.providerPersonId}
                          </Badge>
                        ))
                      ) : (
                        <Badge variant="neutral">Manual</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <PeopleRowActions person={person} canDelete={canDelete} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-foreground-secondary">
          <span>
            Page {result.page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {result.page > 1 && (
              <Link
                href={href(result.page - 1)}
                className="rounded-sm border border-border-default px-2.5 py-1 hover:bg-surface-2"
              >
                Previous
              </Link>
            )}
            {result.page < totalPages && (
              <Link
                href={href(result.page + 1)}
                className="rounded-sm border border-border-default px-2.5 py-1 hover:bg-surface-2"
              >
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { PERMISSION } from "@townhawll/auth/permissions";
import { franchiseTypeSchema } from "@townhawll/content/franchise-admin";
import { Badge, Button, Input } from "@townhawll/ui";
import Link from "next/link";

import { AdminPagination, AdminTable } from "@/components/admin/admin-results";
import { FilterSelect } from "@/components/filter-select";
import { requireCurrentPermission } from "@/lib/current-staff";
import { franchiseAdmin } from "@townhawll/content/franchise-admin";
import { EditorialCover } from "../collections/shared";
import { CreateFranchiseButton } from "./create-button";
import { franchisePath, franchiseTypeLabel, franchiseTypes } from "./shared";

export const metadata = { title: "Franchises | TownHawll Admin" };

export default async function FranchisesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [staff, params] = await Promise.all([
    requireCurrentPermission(PERMISSION.CONTENT_READ, franchisePath),
    searchParams,
  ]);
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 150) : "";
  const type = franchiseTypeSchema.safeParse(params.type);
  const archived = params.status === "archived";
  const sort =
    params.sort === "updated" ||
    params.sort === "titles" ||
    params.sort === "name-desc"
      ? params.sort
      : "name";
  const page =
    typeof params.page === "string" && /^\d{1,5}$/.test(params.page)
      ? Math.max(1, Number(params.page))
      : 1;
  const result = await franchiseAdmin.list(staff, {
    query: q,
    type: type.data,
    archived,
    sort,
    page,
  });
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Franchises</h1>
        {staff.permissions.has(PERMISSION.CONTENT_CREATE) && (
          <CreateFranchiseButton />
        )}
      </header>
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-44 flex-1 gap-1.5 text-sm sm:max-w-xs">
          Search
          <Input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Search by name"
            maxLength={150}
          />
        </label>
        <FilterSelect
          name="type"
          label="Relationship type"
          defaultValue={type.data}
          options={[{ value: "", label: "All types" }, ...franchiseTypes]}
        />
        <FilterSelect
          name="status"
          label="Status"
          defaultValue={archived ? "archived" : "active"}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ]}
        />
        <FilterSelect
          name="sort"
          label="Sort"
          defaultValue={sort}
          options={[
            { value: "name", label: "Name A–Z" },
            { value: "name-desc", label: "Name Z–A" },
            { value: "updated", label: "Recently updated" },
            { value: "titles", label: "Most titles" },
          ]}
        />
        <Button variant="secondary" type="submit">
          Filter
        </Button>
      </form>
      <AdminTable
        headings={["Name", "Type", "Associated titles", "Last updated"]}
        empty={result.items.length ? "" : "No franchises match these filters."}
      >
        {result.items.map((item) => (
          <tr key={item.id} className="hover:bg-surface-1">
            <td className="px-4 py-2">
              <Link
                href={`${franchisePath}/${item.id}`}
                className="flex items-center gap-3 font-medium hover:underline"
              >
                <span className="w-20 shrink-0">
                  <EditorialCover src={item.coverUrl} />
                </span>{" "}
                {item.name}
              </Link>
            </td>
            <td className="px-4 py-2">
              <Badge variant="neutral">{franchiseTypeLabel(item.type)}</Badge>
            </td>
            <td className="px-4 py-2 tabular-nums">{item._count.titles}</td>
            <td className="px-4 py-2 text-foreground-secondary">
              {item.updatedAt.toLocaleDateString("en-IN", {
                timeZone: "Asia/Kolkata",
              })}
            </td>
          </tr>
        ))}
      </AdminTable>
      <AdminPagination path={franchisePath} query={params} {...result} />
    </div>
  );
}

import { PERMISSION } from "@townhawll/auth/permissions";
import { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import { Button, buttonVariants, Input } from "@townhawll/ui";
import { Search } from "lucide-react";
import Link from "next/link";

import { FilterSelect } from "@/components/filter-select";
import { requireCurrentPermission } from "@/lib/current-staff";
import { CreateEditorialCollection } from "./create-form";
import {
  EditorialCover,
  editorialCollectionsPath,
  EditorialStatus,
} from "./shared";

export default async function EditorialCollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const [staff, search] = await Promise.all([
    requireCurrentPermission(
      PERMISSION.EDITORIAL_MANAGE,
      editorialCollectionsPath,
    ),
    searchParams,
  ]);
  const query =
    typeof search.q === "string" ? search.q.trim().slice(0, 150) : "";
  const status =
    search.status === "published" || search.status === "draft"
      ? search.status
      : undefined;
  const page =
    typeof search.page === "string" && /^\d{1,5}$/.test(search.page)
      ? Math.max(1, Number(search.page))
      : 1;
  const result = await editorialCollectionsAdmin.list(staff, {
    query,
    status,
    page,
  });
  function pageHref(next: number) {
    const params = new URLSearchParams({ q: query, page: String(next) });
    if (status) params.set("status", status);
    return `${editorialCollectionsPath}?${params}`;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Editorial collections
        </h1>
        <CreateEditorialCollection />
      </header>
      <form className="flex flex-wrap items-end gap-3 border-b border-border-subtle pb-5">
        <label className="grid min-w-40 flex-1 gap-1.5 text-sm sm:max-w-sm">
          Search
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-foreground-muted"
            />
            <Input
              type="search"
              name="q"
              placeholder="Search collections"
              defaultValue={query}
              maxLength={150}
              className="pl-9"
            />
          </div>
        </label>
        <FilterSelect
          name="status"
          label="Publication status"
          defaultValue={status}
          options={[
            { value: "", label: "All statuses" },
            { value: "draft", label: "Draft" },
            { value: "published", label: "Published" },
          ]}
        />
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>
      {result.items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-default px-5 py-12 text-center text-sm text-foreground-secondary">
          {query || status || page > 1
            ? "No editorial collections match these filters."
            : "No editorial collections yet. Create a collection to get started."}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {result.items.map((item) => {
            const href = `${editorialCollectionsPath}/${item.id}`;
            return (
              <li key={item.id} className="min-w-0 space-y-2">
                <Link
                  href={href}
                  className="group block rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  <EditorialCover src={item.coverUrl} />
                  <h2 className="mt-2 line-clamp-2 text-base font-semibold group-hover:underline">
                    {item.name}
                  </h2>
                </Link>
                <p className="text-xs text-foreground-muted">
                  {item._count.items}{" "}
                  {item._count.items === 1 ? "title" : "titles"} · Updated{" "}
                  {item.updatedAt.toLocaleDateString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <EditorialStatus
                    published={Boolean(item.publishedAt)}
                    featured={item.featured}
                  />
                  <Link
                    aria-label={`Manage ${item.name}`}
                    className={buttonVariants({
                      variant: "secondary",
                      size: "sm",
                    })}
                    href={href}
                  >
                    Manage
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(page > 1 || page * result.pageSize < result.total) && (
        <nav
          aria-label="Editorial collection pages"
          className="flex items-center gap-3"
        >
          {page > 1 && (
            <Link
              className={buttonVariants({ variant: "secondary", size: "sm" })}
              href={pageHref(page - 1)}
            >
              Previous
            </Link>
          )}
          <span className="text-sm">Page {page}</span>
          {page * result.pageSize < result.total && (
            <Link
              className={buttonVariants({ variant: "secondary", size: "sm" })}
              href={pageHref(page + 1)}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

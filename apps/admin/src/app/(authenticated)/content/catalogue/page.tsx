import Link from "next/link";
import Form from "next/form";
import { PERMISSION } from "@townhawll/auth/permissions";
import { parseCatalogueFilters } from "@townhawll/content/catalogue-library";
import { catalogueAdmin } from "@townhawll/content/catalogue-admin";
import { Badge, Button, Input } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";
import { PreviewImage } from "@/components/content-import/preview-image";
import { FilterSelect } from "@/components/filter-select";
import { RestoreTitleButton } from "@/components/catalogue/restore-title-button";

const path = "/content/catalogue";
export const metadata = { title: "Catalogue Library | TownHawll Admin" };

export default async function CataloguePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_READ, path);
  const filters = parseCatalogueFilters(await searchParams);
  const result = await catalogueAdmin.list(staff, filters);
  const deleted = filters.visibility === "deleted";
  const canRestore =
    deleted && staff.permissions.has(PERMISSION.CONTENT_DELETE);
  function href(page: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filters, page })) {
      if (value) params.set(key, String(value));
    }
    return `${path}?${params}`;
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          Catalogue Library
        </h1>
        {staff.permissions.has(PERMISSION.CONTENT_CREATE) && (
          <Link
            className="rounded-md border border-border-default px-3 py-2 text-sm hover:bg-surface-2"
            href="/content/new"
          >
            Import content
          </Link>
        )}
      </div>
      <Form
        action={path}
        key={JSON.stringify(filters)}
        className="grid items-end gap-3 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <label className="grid gap-1.5 text-sm sm:col-span-2">
          Search titles
          <Input
            type="search"
            name="q"
            maxLength={150}
            placeholder="Title or alternate title"
            defaultValue={filters.q}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Franchise
          <Input
            name="franchise"
            maxLength={150}
            defaultValue={filters.franchise}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Release year
          <Input
            name="year"
            type="number"
            min={1800}
            max={9998}
            defaultValue={filters.year}
          />
        </label>
        {(
          [
            [
              "type",
              "Type",
              [
                ["", "All types"],
                ["MOVIE", "Movies"],
                ["SERIES", "Series"],
                ["GAME", "Games"],
              ],
            ],
            [
              "status",
              "Publication",
              [
                ["", "All statuses"],
                ["DRAFT", "Draft"],
                ["PUBLISHED", "Published"],
                ["HIDDEN", "Hidden"],
                ["ARCHIVED", "Archived"],
              ],
            ],
            [
              "provider",
              "Provider",
              [
                ["", "All providers"],
                ["TMDB", "TMDB"],
                ["IGDB", "IGDB"],
                ["STEAM", "Steam"],
              ],
            ],
            [
              "visibility",
              "Catalogue view",
              [
                ["active", "Current titles"],
                ["deleted", "Deleted titles"],
              ],
            ],
            [
              "sort",
              "Sort by",
              [
                ["updated", "Recently updated"],
                ["title", "Title A–Z"],
                ["release", "Newest release"],
              ],
            ],
          ] as const
        ).map(([name, label, options]) => (
          <FilterSelect
            key={name}
            name={name}
            label={label}
            defaultValue={filters[name]}
            options={options.map(([value, label]) => ({ value, label }))}
          />
        ))}
        <div className="flex items-center gap-3">
          <Button type="submit">Apply filters</Button>
          <Link
            className="text-sm text-foreground-secondary hover:underline"
            href={path}
          >
            Clear
          </Link>
        </div>
      </Form>
      <div className="overflow-auto rounded-lg border border-border-default">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="border-b border-border-default bg-surface-1 text-foreground-secondary">
            <tr>
              {[
                "Title",
                "Type",
                "Publication",
                "Artwork",
                ...(canRestore ? ["Actions"] : []),
              ].map((heading) => (
                <th key={heading} scope="col" className="px-4 py-3 font-medium">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {result.titles.map((title) => {
              const poster = title.artwork.find(
                ({ purpose }) => purpose === "POSTER",
              );
              const hero = title.artwork.find(
                ({ purpose }) => purpose === "HERO_ART",
              );
              const year =
                title.primaryReleaseDate?.getUTCFullYear() ??
                (title.partialReleaseDate &&
                typeof title.partialReleaseDate === "object" &&
                "year" in title.partialReleaseDate &&
                typeof title.partialReleaseDate.year === "number"
                  ? title.partialReleaseDate.year
                  : null);
              const identity = (
                <>
                  <PreviewImage
                    src={poster?.preview ?? null}
                    title=""
                    className="w-9"
                  />
                  <span>
                    {title.title}
                    {year && (
                      <span className="mt-0.5 block text-xs font-normal text-foreground-muted">
                        {year}
                      </span>
                    )}
                  </span>
                </>
              );
              return (
                <tr key={title.id} className="hover:bg-surface-1">
                  <th scope="row" className="px-4 py-3 font-medium">
                    {deleted ? (
                      <span className="flex items-center gap-3">
                        {identity}
                      </span>
                    ) : (
                      <Link
                        className="flex items-center gap-3 hover:underline"
                        href={`${path}/${title.id}`}
                      >
                        {identity}
                      </Link>
                    )}
                  </th>
                  <td className="px-4 py-3 capitalize">
                    {title.type.toLowerCase()}
                  </td>
                  <td className="px-4 py-3">
                    <Badge className="capitalize">
                      {title.deletedAt
                        ? "Deleted"
                        : title.publicationStatus.toLowerCase()}
                    </Badge>
                  </td>
                  {canRestore && (
                    <td className="px-4 py-3">
                      <RestoreTitleButton
                        id={title.id}
                        title={title.title}
                        revision={title.updatedAt.toISOString()}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 text-foreground-secondary">
                    <div>Poster · {poster?.state ?? "Missing"}</div>
                    {hero && <div>Hero · {hero.state}</div>}
                  </td>
                </tr>
              );
            })}
            {!result.total && (
              <tr>
                <td
                  colSpan={canRestore ? 5 : 4}
                  className="px-4 py-12 text-center text-foreground-secondary"
                >
                  {deleted
                    ? "No deleted titles match these filters."
                    : "No catalogue titles match these filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <nav
        aria-label="Catalogue pages"
        className="flex flex-wrap items-center justify-between gap-3 text-sm"
      >
        <p className="text-foreground-secondary">
          {result.total} {result.total === 1 ? "title" : "titles"} · Page{" "}
          {result.page} of {result.pages}
        </p>
        <div className="flex gap-4">
          {result.page > 1 && (
            <Link className="hover:underline" href={href(result.page - 1)}>
              Previous
            </Link>
          )}
          {result.page < result.pages && (
            <Link className="hover:underline" href={href(result.page + 1)}>
              Next
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}

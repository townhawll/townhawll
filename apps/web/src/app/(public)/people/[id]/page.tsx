import { findPublicPersonDetail } from "@townhawll/content/public-catalogue";
import { db } from "@townhawll/db";
import { Avatar, buttonVariants } from "@townhawll/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { TitleCard } from "@/components/catalogue";
import { ArtworkZoom } from "@/components/catalogue/artwork-zoom";
import { toCatalogueTitleItem } from "@/lib/public-catalogue-adapters";

const birthdayFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "long",
  timeZone: "UTC",
});

export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ id }, { page }] = await Promise.all([params, searchParams]);
  const person = await findPublicPersonDetail(
    db,
    id,
    typeof page === "string" && /^\d{1,6}$/.test(page) ? Number(page) : 1,
  );
  if (!person) notFound();

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-5 sm:gap-7">
        <div className="shrink-0">
          <ArtworkZoom
            src={person.imageUrl}
            label={`Portrait of ${person.name}`}
            size="portrait"
          >
            <Avatar
              alt={`Portrait of ${person.name}`}
              fallback={person.name}
              imageClassName="object-top"
              src={person.imageUrl}
              className="h-32 w-24 rounded-lg text-5xl ring-1 ring-white/10 sm:h-44 sm:w-32 sm:text-6xl"
            />
          </ArtworkZoom>
        </div>
        <div className="min-w-0 space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-4xl">
            {person.name}
          </h1>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {person.birthday && (
              <div>
                <dt className="text-foreground-muted">Born</dt>
                <dd>{birthdayFormat.format(new Date(person.birthday))}</dd>
              </div>
            )}
            {person.placeOfBirth && (
              <div>
                <dt className="text-foreground-muted">Birthplace</dt>
                <dd>{person.placeOfBirth}</dd>
              </div>
            )}
          </dl>
        </div>
      </div>
      {person.biography && (
        <section aria-labelledby="biography-heading" className="space-y-3">
          <h2 id="biography-heading" className="text-xl font-semibold">
            Biography
          </h2>
          <p className="max-w-[78ch] text-sm leading-7 whitespace-pre-line text-foreground-secondary">
            {person.biography}
          </p>
        </section>
      )}
      <section aria-labelledby="filmography-heading" className="space-y-4">
        <h2
          id="filmography-heading"
          className="border-b border-border-subtle pb-3 text-xl font-semibold"
        >
          Filmography
        </h2>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {person.titles.map(({ title, roles }) => (
            <li key={title.id} className="min-w-0">
              <TitleCard item={toCatalogueTitleItem(title)} titleLines={2} />
              {roles.length > 0 && (
                <p className="mt-1 text-xs text-foreground-secondary">
                  {roles.join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
        {person.pageCount > 1 && (
          <nav
            aria-label="Filmography pages"
            className="flex items-center gap-3 text-sm"
          >
            {person.page > 1 && (
              <Link
                className={buttonVariants({ size: "sm", variant: "secondary" })}
                href={`?page=${person.page - 1}`}
              >
                Previous
              </Link>
            )}
            <span>
              Page {person.page} of {person.pageCount}
            </span>
            {person.page < person.pageCount && (
              <Link
                className={buttonVariants({ size: "sm", variant: "secondary" })}
                href={`?page=${person.page + 1}`}
              >
                Next
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}

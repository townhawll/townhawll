import Link from "next/link";

import { SectionBlock } from "./section-block";

export function TaxonomyChipList({
  items,
  label = "Genres and categories",
}: {
  items: readonly { name: string; href: string }[];
  label?: string;
}) {
  if (items.length === 0) return null;

  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {items.map(({ name, href }) => (
        <li key={href}>
          <Link
            href={href}
            className="inline-flex rounded-sm bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
          >
            {name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function TitleOverviewSection({
  overview,
  taxonomyLinks = [],
}: {
  overview?: string | null | undefined;
  taxonomyLinks?: readonly { name: string; href: string }[] | undefined;
}) {
  const trimmedOverview = overview?.trim() || null;

  if (!trimmedOverview && taxonomyLinks.length === 0) {
    return (
      <SectionBlock heading="Overview" headingId="title-overview-heading">
        <p className="text-sm text-foreground-muted">
          No synopsis is available for this title yet.
        </p>
      </SectionBlock>
    );
  }

  return (
    <SectionBlock heading="Overview" headingId="title-overview-heading">
      <div className="space-y-4">
        {trimmedOverview ? (
          <p className="max-w-[68ch] whitespace-pre-line text-sm leading-7 text-foreground-secondary sm:text-[15px]">
            {trimmedOverview}
          </p>
        ) : null}
        <TaxonomyChipList items={taxonomyLinks} />
      </div>
    </SectionBlock>
  );
}

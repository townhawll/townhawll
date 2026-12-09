import { SectionBlock } from "./section-block";

export function TaxonomyChipList({
  items,
  label = "Genres and themes",
}: {
  items: readonly string[];
  label?: string;
}) {
  if (items.length === 0) return null;

  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {items.map((tag) => (
        <li
          className="rounded-sm bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground-secondary"
          key={tag}
        >
          {tag}
        </li>
      ))}
    </ul>
  );
}

export function TitleOverviewSection({
  genres,
  overview,
  themes,
}: {
  genres?: readonly string[] | undefined;
  overview?: string | null | undefined;
  themes?: readonly string[] | undefined;
}) {
  const trimmedOverview = overview?.trim() || null;
  const taxonomyTags = [...new Set([...(genres ?? []), ...(themes ?? [])])];

  if (!trimmedOverview && taxonomyTags.length === 0) {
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
        <TaxonomyChipList items={taxonomyTags} />
      </div>
    </SectionBlock>
  );
}

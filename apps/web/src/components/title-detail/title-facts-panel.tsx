import { buildTitleFactItems } from "./title-detail-format";
import type { TitleDetailCompany, TitleDetailData } from "./title-detail-types";

export function TitleFactsPanel({ data }: { data: TitleDetailData }) {
  const facts = buildTitleFactItems(data);
  if (facts.length === 0) return null;

  return (
    <section aria-labelledby="title-facts-heading" className="space-y-3">
      <h2
        className="text-sm font-semibold tracking-tight text-foreground"
        id="title-facts-heading"
      >
        Information
      </h2>

      <dl className="divide-y divide-border-subtle">
        {facts.map((fact) => (
          <div
            className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-3 py-2.5 first:pt-0 last:pb-0"
            key={fact.label}
          >
            <dt className="text-xs text-foreground-muted">{fact.label}</dt>
            <dd className="min-w-0 break-words text-xs font-medium text-foreground-secondary sm:text-sm">
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CompanyTagList({
  companies,
  heading,
  headingId,
}: {
  companies: readonly TitleDetailCompany[];
  heading: string;
  headingId: string;
}) {
  if (companies.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2
        className="text-sm font-semibold tracking-tight text-foreground"
        id={headingId}
      >
        {heading}
      </h2>

      <ul className="flex flex-wrap gap-2">
        {companies.map((company) => (
          <li
            className="rounded-sm bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground-secondary"
            key={company.id}
          >
            {company.name}
          </li>
        ))}
      </ul>
    </section>
  );
}

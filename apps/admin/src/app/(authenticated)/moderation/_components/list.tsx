import Link from "next/link";
import { Badge } from "@townhawll/ui";
import type { ReactNode } from "react";

import { param, type Query } from "../ui";

export function ModerationTable({
  headings,
  empty,
  children,
}: {
  headings: string[];
  empty?: string;
  children?: ReactNode;
}) {
  if (empty)
    return (
      <p className="rounded-lg border border-border-default px-4 py-10 text-center text-sm text-foreground-secondary">
        {empty}
      </p>
    );
  return (
    <div className="overflow-auto rounded-lg border border-border-default">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="border-b border-border-default bg-surface-1 text-foreground-secondary">
          <tr>
            {headings.map((heading) => (
              <th key={heading} scope="col" className="px-4 py-3 font-medium">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-default">{children}</tbody>
      </table>
    </div>
  );
}

export function ModerationPagination({
  path,
  query,
  page,
  pageSize,
  total,
}: {
  path: string;
  query: Query;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  function href(next: number) {
    const search = new URLSearchParams();
    for (const key of Object.keys(query)) {
      const value = param(query, key);
      if (key !== "page" && value) search.set(key, value);
    }
    search.set("page", String(next));
    return `${path}?${search}`;
  }
  return (
    <nav
      aria-label="Result pages"
      className="flex flex-wrap justify-between gap-3 text-sm"
    >
      <p className="text-foreground-secondary">
        {total} results · Page {Math.min(page, pages)} of {pages}
      </p>
      <div className="flex gap-4">
        {page > 1 && (
          <Link
            className="hover:underline"
            href={href(Math.min(page - 1, pages))}
          >
            Previous
          </Link>
        )}
        {page < pages && (
          <Link className="hover:underline" href={href(page + 1)}>
            Next
          </Link>
        )}
      </div>
    </nav>
  );
}

export function ModerationStatus({
  label,
  status,
}: {
  label: string;
  status: string;
}) {
  const variant =
    status === "RESOLVED" || status === "ACTIVE"
      ? "success"
      : status === "BANNED"
        ? "danger"
        : status === "IN_REVIEW" || status === "RESTRICTED"
          ? "warning"
          : "neutral";
  return <Badge variant={variant}>{label}</Badge>;
}

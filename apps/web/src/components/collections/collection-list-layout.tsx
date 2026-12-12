import { buttonVariants, cn } from "@townhawll/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

export type CollectionSearchParams = Record<
  string,
  string | string[] | undefined
>;

export function readCollectionPage(value: unknown) {
  return typeof value === "string" && /^\d{1,6}$/.test(value)
    ? Math.max(1, Math.min(100_000, Number(value)))
    : 1;
}

export function CollectionNavigation({
  current,
  signedIn,
}: {
  current: "discover" | "all" | "my-collections";
  signedIn: boolean;
}) {
  const tabs = [
    ["discover", "Discover"],
    ["all", "All Collections"],
    ...(signedIn ? [["my-collections", "My Collections"]] : []),
  ];
  return (
    <nav
      aria-label="Collections"
      className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-border-subtle"
    >
      {tabs.map(([value, label]) => (
        <Link
          key={value}
          href={`/collections/${value}`}
          aria-current={current === value ? "page" : undefined}
          className={cn(
            "border-b py-2.5 text-sm font-medium",
            current === value
              ? "border-foreground text-foreground"
              : "border-transparent text-foreground-secondary hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function CollectionPagination({
  base,
  query,
  page,
  pageSize,
  total,
  label = "Collection pages",
}: {
  base: string;
  query: CollectionSearchParams;
  page: number;
  pageSize: number;
  total: number;
  label?: string;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (pageCount === 1 && page === 1) return null;
  function href(next: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (key !== "page" && typeof value === "string") params.set(key, value);
    }
    if (next > 1) params.set("page", String(next));
    const suffix = params.toString();
    return suffix ? `${base}?${suffix}` : base;
  }
  return (
    <nav aria-label={label} className="flex items-center justify-center gap-3">
      {page > 1 && (
        <Link
          className={buttonVariants({ size: "sm", variant: "secondary" })}
          href={href(Math.min(page - 1, pageCount))}
        >
          <ChevronLeft className="size-4" />
          Previous
        </Link>
      )}
      <span className="text-xs text-foreground-secondary">
        Page {Math.min(page, pageCount)} of {pageCount}
      </span>
      {page < pageCount && (
        <Link
          className={buttonVariants({ size: "sm", variant: "secondary" })}
          href={href(page + 1)}
        >
          Next
          <ChevronRight className="size-4" />
        </Link>
      )}
    </nav>
  );
}

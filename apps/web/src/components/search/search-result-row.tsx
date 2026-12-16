"use client";

import { Avatar, cn } from "@townhawll/ui";
import Link from "next/link";

import { CompactTitleCard } from "@/components/catalogue";
import { CollectionCover } from "@/components/collections/collection-cover";
import { getSearchResultHref } from "./search-helpers";
import type {
  SearchCollectionResult,
  SearchPersonResult,
  SearchResultItem,
  SearchTitleMatch,
  SearchUserResult,
} from "./search-types";

const MATCH_KIND_LABELS: Record<SearchTitleMatch["kind"], string> = {
  VERSION: "version",
  EDITION: "edition",
  ADD_ON: "DLC",
};

function formatMatchedContentHint(
  matches: readonly SearchTitleMatch[],
): string | null {
  if (matches.length === 0) {
    return null;
  }
  const visible = matches.slice(0, 2);
  const first = visible[0];
  if (!first) {
    return null;
  }
  const label = MATCH_KIND_LABELS[first.kind];
  const names = visible.map((match) => match.name).join(", ");
  const remaining = matches.length - visible.length;
  return remaining > 0
    ? `Matches ${label}: ${names} (+${remaining} more)`
    : `Matches ${label}: ${names}`;
}

function PersonRowContent({ person }: { person: SearchPersonResult }) {
  return (
    <>
      <Avatar
        alt={`${person.name} portrait`}
        className="size-10 rounded-full text-5xl text-foreground-secondary"
        fallback={person.name}
        src={person.imageUrl ?? null}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-foreground sm:text-sm">
          {person.name}
        </p>
        {person.role?.trim() ? (
          <p className="mt-0.5 truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
            {person.role.trim()}
          </p>
        ) : null}
      </div>
    </>
  );
}

function UserRowContent({ user }: { user: SearchUserResult }) {
  return (
    <>
      <Avatar
        alt={`${user.displayName} avatar`}
        className="size-10 rounded-full text-5xl text-foreground-secondary"
        fallback={user.displayName}
        src={user.avatarUrl ?? null}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-foreground sm:text-sm">
          {user.displayName}
        </p>
        <p className="mt-0.5 truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
          @{user.username}
        </p>
      </div>
    </>
  );
}

function CollectionRowContent({
  collection,
}: {
  collection: SearchCollectionResult;
}) {
  const creatorLabel = collection.creatorUsername?.trim()
    ? `@${collection.creatorUsername.trim()}`
    : collection.creatorName?.trim() || null;

  const countLabel =
    typeof collection.itemCount === "number" &&
    Number.isInteger(collection.itemCount) &&
    collection.itemCount >= 0
      ? `${collection.itemCount} ${collection.itemCount === 1 ? "title" : "titles"}`
      : null;

  const metaParts = [creatorLabel, countLabel].filter(Boolean);

  return (
    <>
      <div className="w-16 shrink-0">
        <CollectionCover src={collection.coverUrl} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-foreground sm:text-sm">
          {collection.name}
        </p>
        {metaParts.length > 0 ? (
          <p className="mt-0.5 truncate text-[11px] leading-tight text-foreground-muted sm:text-xs">
            {metaParts.join(" · ")}
          </p>
        ) : null}
      </div>
    </>
  );
}

export interface SearchResultRowProps {
  className?: string | undefined;
  isSelected?: boolean | undefined;
  onNavigate?: (() => void) | undefined;
  result: SearchResultItem;
  showTitleKind?: boolean | undefined;
}

export function SearchResultRow({
  className,
  isSelected = false,
  onNavigate,
  result,
  showTitleKind = true,
}: SearchResultRowProps) {
  if (result.kind === "title") {
    const matchedHint = result.matchedContent
      ? formatMatchedContentHint(result.matchedContent)
      : null;

    return (
      <div
        className={cn(
          "rounded-sm transition-colors duration-fast",
          isSelected && "bg-surface-hover ring-1 ring-border-strong",
          className,
        )}
        onClick={onNavigate}
      >
        <CompactTitleCard item={result.item} showKind={showTitleKind} />
        {matchedHint ? (
          <p className="truncate px-2 pb-1.5 text-[11px] text-foreground-subtle">
            {matchedHint}
          </p>
        ) : null}
      </div>
    );
  }

  const href = getSearchResultHref(result);
  const content =
    result.kind === "person" ? (
      <PersonRowContent person={result} />
    ) : result.kind === "user" ? (
      <UserRowContent user={result} />
    ) : (
      <CollectionRowContent collection={result} />
    );

  const label =
    result.kind === "person"
      ? result.name
      : result.kind === "user"
        ? `${result.displayName} (@${result.username})`
        : result.name;

  const rowClasses = cn(
    "group flex min-w-0 items-center gap-3 rounded-sm px-2 py-1.5 transition-colors duration-fast",
    href
      ? "hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      : "cursor-default",
    isSelected && "bg-surface-hover ring-1 ring-border-strong",
    className,
  );

  if (href) {
    return (
      <Link
        className={rowClasses}
        href={href}
        title={label}
        {...(onNavigate ? { onClick: onNavigate } : {})}
      >
        {content}
      </Link>
    );
  }

  return (
    <div className={rowClasses} title={label}>
      {content}
    </div>
  );
}

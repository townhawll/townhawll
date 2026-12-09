"use client";

import { Avatar, cn } from "@townhawll/ui";
import { Folder } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { CompactTitleCard } from "@/components/catalogue";
import { getSearchResultHref } from "./search-helpers";
import type {
  SearchCollectionResult,
  SearchPersonResult,
  SearchResultItem,
  SearchUserResult,
} from "./search-types";

function CollectionArtwork({
  collageUrls,
  coverUrl,
  name,
}: {
  collageUrls?: readonly string[] | undefined;
  coverUrl?: string | null | undefined;
  name: string;
}) {
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const validCollage = (collageUrls ?? []).filter(Boolean).slice(0, 4);
  const trimmedCover = coverUrl?.trim() || null;

  if (validCollage.length >= 2) {
    return (
      <div
        aria-label={`${name} artwork collage`}
        className="grid size-10 shrink-0 grid-cols-2 grid-rows-2 gap-px overflow-hidden rounded-sm bg-border-subtle"
        role="img"
      >
        {validCollage.map((url, idx) => (
          <div className="relative bg-surface-2" key={`${url}-${idx}`}>
            <Image
              alt=""
              className="object-cover"
              fill
              sizes="20px"
              src={url}
              unoptimized={/^https?:\/\//i.test(url)}
            />
          </div>
        ))}
      </div>
    );
  }

  if (trimmedCover && failedCover !== trimmedCover) {
    return (
      <div className="relative size-10 shrink-0 overflow-hidden rounded-sm bg-surface-2">
        <Image
          alt={`${name} cover`}
          className="object-cover"
          fill
          onError={() => setFailedCover(trimmedCover)}
          sizes="40px"
          src={trimmedCover}
          unoptimized={/^https?:\/\//i.test(trimmedCover)}
        />
      </div>
    );
  }

  return (
    <div
      aria-label={`${name} collection`}
      className="flex size-10 shrink-0 items-center justify-center rounded-sm border border-border-subtle bg-surface-2 text-foreground-disabled"
      role="img"
    >
      <Folder aria-hidden="true" className="size-4" />
    </div>
  );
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
      <CollectionArtwork
        collageUrls={collection.collageUrls}
        coverUrl={collection.coverUrl}
        name={collection.name}
      />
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

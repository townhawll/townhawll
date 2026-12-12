"use client";

import type { TitleReviewPage } from "@townhawll/content/title-reviews";
import { Avatar, Button, cn } from "@townhawll/ui";
import { Ellipsis, Heart } from "lucide-react";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";

import {
  revealTitleReviewAction,
  setReviewHelpfulVoteAction,
} from "@/lib/title-review-actions";

type Review = TitleReviewPage["items"][number];
type ReviewIdentity =
  | { review: Review; titleLink?: undefined }
  | {
      review: Omit<Review, "author" | "isOwn">;
      titleLink: { href: string; label: string; metadata?: string | undefined };
    };
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function relativePublicationTime(date: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(date)) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), "hour");
  const days = Math.floor(minutes / 1440);
  if (days < 30) return relative.format(-days, "day");
  if (days < 365) return relative.format(-Math.floor(days / 30), "month");
  return relative.format(-Math.floor(days / 365), "year");
}

export function ReviewRatingBadge({ rating }: { rating: Review["rating"] }) {
  return (
    rating && (
      <span
        className="w-fit shrink-0 rounded-full px-2 py-0.5 text-[11px] leading-5 font-semibold text-background"
        style={{ backgroundColor: rating.colour }}
      >
        {rating.label}
      </span>
    )
  );
}

function HelpfulVote({
  review,
  isOwn,
  signInHref,
}: {
  review: Pick<Review, "id" | "helpfulCount" | "viewerHasVoted">;
  isOwn: boolean;
  signInHref?: string | undefined;
}) {
  const [vote, setOptimisticVote] = useOptimistic({
    helpfulCount: review.helpfulCount,
    viewerHasVoted: review.viewerHasVoted,
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const tally = `${vote.helpfulCount} ${vote.helpfulCount === 1 ? "like" : "likes"}`;
  const layout = "inline-flex items-center gap-1.5 text-xs";
  const interactive = `${layout} min-h-8 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default`;
  const content = (
    <>
      <Heart
        aria-hidden="true"
        className={cn("size-3.5", vote.viewerHasVoted && "fill-current")}
      />
      <span className="tabular-nums">{vote.helpfulCount}</span>
    </>
  );
  if (isOwn)
    return (
      <span className={cn(layout, "text-foreground-muted")} title={tally}>
        {content}
        <span className="sr-only">
          {" "}
          {vote.helpfulCount === 1 ? "like" : "likes"}
        </span>
      </span>
    );
  if (signInHref)
    return (
      <Link
        href={signInHref}
        aria-label={`Sign in to like this review (${tally})`}
        title="Sign in to like this review"
        className={cn(
          interactive,
          "text-foreground-muted hover:text-foreground",
        )}
      >
        {content}
      </Link>
    );

  return (
    <div className="space-y-1">
      <button
        type="button"
        aria-label={`Like review (${tally})`}
        aria-pressed={vote.viewerHasVoted}
        title={vote.viewerHasVoted ? "Unlike review" : "Like review"}
        className={cn(
          interactive,
          vote.viewerHasVoted
            ? "text-danger"
            : "text-foreground-muted hover:text-foreground",
        )}
        disabled={pending}
        onClick={() => {
          const enabled = !review.viewerHasVoted;
          setError(null);
          startTransition(async () => {
            setOptimisticVote({
              helpfulCount: review.helpfulCount + (enabled ? 1 : -1),
              viewerHasVoted: enabled,
            });
            try {
              const result = await setReviewHelpfulVoteAction({
                reviewId: review.id,
                enabled,
              });
              if (!result.ok) setError(result.error);
            } catch {
              setError("Could not save your vote. Please try again.");
            }
          });
        }}
      >
        {content}
      </button>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function TitleReviewRow({
  review,
  now,
  titleId,
  titleLink,
  onEdit,
  onDelete,
  signInHref,
  isOwn = "isOwn" in review && review.isOwn,
}: ReviewIdentity & {
  now: number;
  titleId: string;
  isOwn?: boolean;
  signInHref?: string | undefined;
  onEdit?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const text = review.text ?? revealed;
  const characters = text ? Array.from(text) : [];
  const isLong = characters.length > 320;
  const author = "author" in review ? review.author : null;

  function reveal() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await revealTitleReviewAction(titleId, review.id);
        if (result.ok) setRevealed(result.text);
        else setError(result.error);
      } catch {
        setError("Could not reveal this review. Please try again.");
      }
    });
  }

  return (
    <article className={cn("min-w-0 space-y-2.5", !titleLink && "py-4")}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {!titleLink && author && (
            <Avatar
              alt=""
              className="size-9 rounded-full text-3xl"
              fallback={author.username}
              src={author.avatarUrl}
            />
          )}
          <div className="min-w-0">
            {titleLink ? (
              <>
                <h2 className="text-base leading-tight font-semibold sm:text-lg">
                  <Link
                    className="wrap-anywhere hover:underline"
                    href={titleLink.href}
                  >
                    {titleLink.label}
                  </Link>
                </h2>
                {titleLink.metadata && (
                  <p className="mt-1 text-xs text-foreground-secondary">
                    {titleLink.metadata}
                  </p>
                )}
              </>
            ) : (
              author && (
                <Link
                  className="block truncate text-sm font-semibold hover:underline"
                  href={author.href}
                >
                  @{author.username}
                </Link>
              )
            )}
            <p
              className={cn(
                "text-xs text-foreground-secondary",
                titleLink && "mt-1.5",
              )}
            >
              <time
                dateTime={review.createdAt}
                title={review.createdAt.slice(0, 10)}
              >
                {relativePublicationTime(review.createdAt, now)}
              </time>
              {review.edited && " · Edited"}
              {review.spoiler && " · Spoilers"}
            </p>
          </div>
        </div>
        <ReviewRatingBadge rating={review.rating} />
        {(onEdit || onDelete) && (
          <details className="relative text-xs">
            <summary
              aria-label="Review options"
              className="grid size-8 cursor-pointer list-none place-items-center rounded-md text-foreground-secondary hover:bg-surface-hover [&::-webkit-details-marker]:hidden"
            >
              <Ellipsis aria-hidden="true" className="size-4" />
            </summary>
            <div className="absolute top-full right-0 z-10 grid min-w-28 rounded-md border border-border-default bg-surface-2 p-1">
              {onEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(event) => {
                    event.currentTarget
                      .closest("details")
                      ?.removeAttribute("open");
                    onEdit();
                  }}
                >
                  Edit review
                </Button>
              )}
              {onDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(event) => {
                    const details = event.currentTarget.closest("details");
                    details?.removeAttribute("open");
                    details?.querySelector("summary")?.focus();
                    onDelete();
                  }}
                >
                  Delete review
                </Button>
              )}
            </div>
          </details>
        )}
      </header>
      {text === null ? (
        <div className="space-y-2 text-xs text-foreground-secondary">
          <div
            aria-busy={pending}
            className="relative isolate grid min-h-16 place-items-center"
          >
            <p
              aria-hidden="true"
              className="pointer-events-none col-start-1 row-start-1 line-clamp-3 w-full text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap select-none opacity-80 blur-[5px]"
            >
              {review.spoilerPreview}
            </p>
            <Button
              className="relative col-start-1 row-start-1 h-7 rounded-full border-border-strong bg-surface-3 px-3"
              disabled={pending}
              onClick={reveal}
              size="sm"
              variant="secondary"
            >
              {pending ? "Revealing…" : "Show Spoilers"}
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground">
            {isLong && !expanded
              ? characters.slice(0, 320).join("").trimEnd() + "…"
              : text}
          </p>
          {isLong && (
            <button
              aria-expanded={expanded}
              className="cursor-pointer text-xs font-medium text-foreground-secondary underline-offset-2 hover:underline"
              onClick={() => setExpanded(!expanded)}
              type="button"
            >
              {expanded ? "Show less" : "Read more"}
            </button>
          )}
        </div>
      )}
      <HelpfulVote review={review} isOwn={isOwn} signInHref={signInHref} />
    </article>
  );
}

"use client";

import { Button, cn } from "@townhawll/ui";
import { Check, Eye } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setSeasonWatchedAction } from "@/lib/season-watch-action";

const detailActionClass =
  "inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold";

export function SeasonWatchButton({
  titleId,
  seasonId,
  watched,
  canChange,
  loginHref,
  compact = false,
  seasonName,
}: {
  titleId: string;
  seasonId: string;
  watched: boolean;
  canChange: boolean;
  loginHref?: string | undefined;
  compact?: boolean;
  seasonName?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);
  const action = watched ? "Mark as unwatched" : "Mark as watched";
  const label = seasonName
    ? watched
      ? `Mark ${seasonName} as unwatched`
      : `Mark ${seasonName} as watched`
    : action;
  const iconClass = cn(
    "inline-grid size-8 shrink-0 place-items-center rounded-full text-foreground-muted focus-visible:outline-2 focus-visible:outline-offset-2",
    watched && "bg-emerald-500/10 text-emerald-400",
    "hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60",
  );

  if (loginHref)
    return compact ? (
      <Link
        href={loginHref}
        className={iconClass}
        aria-label={`Sign in to ${label.toLowerCase()}`}
        title="Sign in to mark as watched"
      >
        <Eye aria-hidden="true" className="size-4" />
      </Link>
    ) : (
      <Link
        href={loginHref}
        className={cn(
          detailActionClass,
          "bg-surface-3 text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2",
        )}
      >
        <Eye aria-hidden="true" className="size-4 shrink-0" />
        Sign in to track
      </Link>
    );

  function toggle() {
    setError(false);
    startTransition(async () => {
      try {
        setError(
          !(await setSeasonWatchedAction({
            titleId,
            seasonId,
            watched: !watched,
          })),
        );
      } catch {
        setError(true);
      }
    });
  }

  if (compact)
    return (
      <>
        <button
          type="button"
          className={cn(iconClass, "cursor-pointer")}
          aria-label={label}
          title={action}
          aria-pressed={watched}
          disabled={pending || !canChange}
          onClick={toggle}
        >
          {watched ? (
            <svg
              aria-hidden="true"
              className="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M11 19c-4.3-.4-7.3-3.5-9-7 1.8-3.7 5.2-7 10-7s8.2 3.3 10 7l-.6 1.1" />
              <circle cx="12" cy="12" r="3" />
              <path d="m14.5 19 2.5 2.5 5-5" />
            </svg>
          ) : (
            <Eye aria-hidden="true" className="size-4" />
          )}
        </button>
        {error && (
          <p
            role="alert"
            className="absolute top-full right-0 z-10 w-40 rounded-md bg-surface-2 p-2 text-xs text-danger"
          >
            Could not update watched status.
          </p>
        )}
      </>
    );

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="ghost"
        className={cn(
          detailActionClass,
          watched
            ? "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300"
            : "bg-surface-3 text-foreground hover:bg-surface-hover",
        )}
        aria-pressed={watched}
        title={action}
        disabled={pending || !canChange}
        onClick={toggle}
      >
        {watched ? (
          <Check aria-hidden="true" className="size-4 shrink-0" />
        ) : (
          <Eye aria-hidden="true" className="size-4 shrink-0" />
        )}
        {pending ? "Saving…" : watched ? "Watched" : "Mark as watched"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not update watched status. Try again.
        </p>
      )}
    </div>
  );
}

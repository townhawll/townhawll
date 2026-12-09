"use client";

import type { AudiencePulse } from "@townhawll/content/audience-pulse";
import { Button, buttonVariants } from "@townhawll/ui";
import Link from "next/link";
import { useState, useTransition } from "react";

import {
  removeTitleRatingAction,
  setTitleRatingAction,
} from "@/lib/audience-pulse-actions";

const percentage = new Intl.NumberFormat("en", {
  maximumFractionDigits: 2,
  style: "percent",
});
const count = new Intl.NumberFormat("en");
const meterPath = "M 15 160 A 145 145 0 0 1 305 160";

function PulseMeter({ pulse }: { pulse: AudiencePulse }) {
  const leading = pulse.dominant ?? pulse.tiedCategories[0];
  const segments = [...pulse.categories]
    .reverse()
    .filter(({ votes }) => votes > 0);

  return (
    <div className="relative mx-auto mt-4 max-w-sm">
      <svg aria-hidden="true" className="block w-full" viewBox="0 0 320 164">
        <path
          className="stroke-border-strong"
          d={meterPath}
          fill="none"
          strokeWidth="16"
        />
        {segments.map(({ category, colour, votes }, index) => {
          const share = (votes / pulse.totalVotes) * 100;
          const gap = segments.length > 1 ? Math.min(1.4, share / 4) : 0;
          const precedingVotes = segments
            .slice(0, index)
            .reduce((total, segment) => total + segment.votes, 0);
          const start = (precedingVotes / pulse.totalVotes) * 100 + gap / 2;
          return (
            <path
              d={meterPath}
              fill="none"
              key={category}
              pathLength="100"
              stroke={colour}
              strokeDasharray={`${share - gap} 100`}
              strokeDashoffset={-start}
              strokeWidth="16"
            />
          );
        })}
      </svg>

      <div className="absolute inset-x-[14%] bottom-1 text-center sm:bottom-2">
        {leading ? (
          <>
            <p
              className="text-xs font-semibold uppercase tracking-wide sm:text-sm"
              style={{ color: pulse.dominant?.colour }}
            >
              {pulse.dominant?.label ?? "Tied lead"}
            </p>
            <p
              className="text-3xl leading-none font-bold tabular-nums sm:text-5xl"
              style={{ color: pulse.dominant?.colour }}
            >
              {percentage.format(leading.percentage / 100)}
            </p>
            <p className="mt-1 text-xs text-foreground-secondary sm:text-sm">
              {count.format(leading.votes)} of {count.format(pulse.totalVotes)}{" "}
              {pulse.totalVotes === 1 ? "vote" : "votes"}
              {pulse.tiedCategories.length > 1 ? " each" : ""}
            </p>
          </>
        ) : (
          <p className="font-semibold text-foreground-secondary">
            No votes yet
          </p>
        )}
      </div>
    </div>
  );
}

export function AudiencePulseCard({
  canRate,
  canRemove,
  initialPulse,
  signInHref,
  verifyHref,
}: {
  canRate: boolean;
  canRemove: boolean;
  initialPulse: AudiencePulse;
  signInHref?: string | undefined;
  verifyHref?: string | undefined;
}) {
  const [updatedPulse, setUpdatedPulse] = useState<AudiencePulse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pending, startTransition] = useTransition();
  const pulse = updatedPulse ?? initialPulse;

  function vote(category: AudiencePulse["viewerRating"]) {
    if (pending || pulse.viewerRating === category) return;
    setError(null);
    setAnnouncement("");
    startTransition(async () => {
      try {
        const result =
          category === null
            ? await removeTitleRatingAction(pulse.titleId)
            : await setTitleRatingAction({ titleId: pulse.titleId, category });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setUpdatedPulse(result.pulse);
        setAnnouncement(
          category === null
            ? "Your rating was removed."
            : "Your rating was saved.",
        );
      } catch {
        setError("Could not update your rating. Please try again.");
      }
    });
  }

  return (
    <>
      <PulseMeter pulse={pulse} />
      <ul
        aria-label="Vote distribution"
        className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4"
      >
        {pulse.categories.map(
          ({ category, colour, label, percentage: share, votes }) => (
            <li key={category}>
              <p
                className="text-lg font-semibold tabular-nums"
                style={{ color: colour }}
              >
                {percentage.format(share / 100)}
              </p>
              <p className="text-xs font-medium">{label}</p>
              <p className="text-xs text-foreground-secondary">
                {count.format(votes)} {votes === 1 ? "vote" : "votes"}
                {pulse.tiedCategories.some(
                  (leader) => leader.category === category,
                )
                  ? " · Tied lead"
                  : ""}
              </p>
            </li>
          ),
        )}
      </ul>

      <div
        aria-busy={pending}
        className="mt-5 space-y-3 border-t border-border-default pt-4"
      >
        {canRate ? (
          <>
            <h3
              className="text-sm font-semibold"
              id="audience-pulse-your-rating"
            >
              What’s your take?
            </h3>
            <div
              aria-labelledby="audience-pulse-your-rating"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              role="group"
            >
              {pulse.categories.map(({ category, colour, label }) => {
                const selected = pulse.viewerRating === category;
                return (
                  <Button
                    aria-pressed={selected}
                    className="h-auto min-h-10 px-2 py-2 text-xs whitespace-normal"
                    disabled={pending}
                    key={category}
                    onClick={() => vote(category)}
                    style={
                      selected
                        ? { backgroundColor: colour, color: "#050505" }
                        : undefined
                    }
                    variant="secondary"
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
          </>
        ) : signInHref ? (
          <Link
            className={buttonVariants({ size: "sm", variant: "secondary" })}
            href={signInHref}
          >
            Sign in to rate
          </Link>
        ) : verifyHref ? (
          <Link
            className={buttonVariants({ size: "sm", variant: "secondary" })}
            href={verifyHref}
          >
            Verify your email to rate
          </Link>
        ) : (
          <p className="text-sm text-foreground-secondary">
            Your account can’t submit ratings.
          </p>
        )}
        {canRemove && pulse.viewerRating ? (
          <Button
            disabled={pending}
            onClick={() => vote(null)}
            size="sm"
            variant="ghost"
          >
            Remove your rating
          </Button>
        ) : null}
        {error ? (
          <p className="text-sm text-foreground" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </>
  );
}

"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import type {
  AudiencePulse,
  AudiencePulseCategory,
} from "@townhawll/content/audience-pulse";
import { Button, buttonVariants } from "@townhawll/ui";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";

import {
  removeTitleRatingAction,
  setTitleRatingAction,
} from "@/lib/audience-pulse-actions";

const count = new Intl.NumberFormat("en");
const radius = 142;
const meterPath = `M 18 158 A ${radius} ${radius} 0 0 1 302 158`;
const arcLength = Math.PI * radius;
const strokeWidth = 17;

function wholeShare(category: AudiencePulseCategory, totalVotes: number) {
  const rounded = Math.round(category.percentage);
  if (category.votes > 0 && rounded === 0) return "<1%";
  if (category.votes < totalVotes && rounded === 100) return ">99%";
  return `${rounded}%`;
}

function PulseMeter({ pulse }: { pulse: AudiencePulse }) {
  const leading = pulse.dominant ?? pulse.tiedCategories[0];
  const segments = [...pulse.categories]
    .reverse()
    .filter(({ votes }) => votes > 0)
    .map((category) => ({
      ...category,
      // Give subpixel slices enough room for a visible rounded mark.
      length: Math.max(3, (category.votes / pulse.totalVotes) * arcLength),
    }));
  const totalLength = segments.reduce(
    (sum, segment) => sum + segment.length,
    0,
  );

  return (
    <div className="relative mx-auto w-full max-w-64 sm:max-w-[17.5rem]">
      <svg aria-hidden="true" className="block w-full" viewBox="0 0 320 170">
        {pulse.totalVotes === 0 && (
          <path
            className="stroke-border-strong"
            d={meterPath}
            fill="none"
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        )}
        {segments.map(({ category, colour, length }, index) => {
          const scale = arcLength / totalLength;
          const slot = length * scale;
          const start =
            segments
              .slice(0, index)
              .reduce((sum, segment) => sum + segment.length, 0) * scale;
          const gap = Math.min(4, slot * 0.3) / 2;
          const before = index > 0 ? gap : 0;
          const after = index < segments.length - 1 ? gap : 0;
          const width = Math.min(strokeWidth, (slot - before - after) * 0.85);
          // Keep both rounded caps within the slice so they never close a gap.
          const dash = slot - before - after - width;
          return (
            <path
              d={meterPath}
              fill="none"
              key={category}
              pathLength={arcLength}
              stroke={colour}
              strokeDasharray={`${dash} ${arcLength}`}
              strokeDashoffset={-(start + before + width / 2)}
              strokeLinecap="round"
              strokeWidth={width}
            />
          );
        })}
      </svg>

      <div className="absolute inset-x-[14%] bottom-3 text-center sm:bottom-3.5">
        {leading ? (
          <>
            <p
              className="text-[11px] leading-tight font-semibold tracking-wide sm:text-xs"
              style={{ color: pulse.dominant?.colour }}
            >
              {pulse.dominant?.label ?? "Audience divided"}
            </p>
            <p
              className="mt-0.5 text-3xl leading-none font-semibold tracking-tight tabular-nums sm:text-4xl"
              style={{ color: pulse.dominant?.colour }}
            >
              {wholeShare(leading, pulse.totalVotes)}
            </p>
            <p className="mt-1 text-[11px] leading-tight text-foreground-secondary sm:text-xs">
              {count.format(leading.votes)} of {count.format(pulse.totalVotes)}{" "}
              {pulse.totalVotes === 1 ? "vote" : "votes"}
              {pulse.tiedCategories.length > 1 ? " each" : ""}
            </p>
          </>
        ) : (
          <p className="text-sm font-medium text-foreground-secondary">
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
  restricted,
  releasePending,
  signInHref,
  verifyHref,
}: {
  canRate: boolean;
  canRemove: boolean;
  initialPulse: AudiencePulse;
  restricted?: boolean;
  releasePending?: boolean;
  signInHref?: string | undefined;
  verifyHref?: string | undefined;
}) {
  const [updatedPulse, setUpdatedPulse] = useState<AudiencePulse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const pulse = updatedPulse ?? initialPulse;

  function vote(category: AudiencePulse["viewerRating"]) {
    if (submitting.current || pending || pulse.viewerRating === category)
      return;
    submitting.current = true;
    setError(null);
    setAnnouncement("");
    startTransition(async () => {
      try {
        const result =
          category === null
            ? await removeTitleRatingAction(pulse.titleId, pulse.seasonId)
            : await setTitleRatingAction({
                titleId: pulse.titleId,
                seasonId: pulse.seasonId,
                category,
              });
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
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <>
      <PulseMeter pulse={pulse} />
      <ul
        aria-label="Vote distribution"
        className="mx-auto grid max-w-xl grid-cols-2 gap-x-3 gap-y-3 text-center min-[440px]:grid-cols-4"
      >
        {pulse.categories.map((entry) => (
          <li
            className="flex min-w-0 flex-col items-center gap-0.5 text-xs"
            key={entry.category}
          >
            <span
              aria-hidden="true"
              className="text-sm font-semibold tabular-nums"
            >
              {wholeShare(entry, pulse.totalVotes)}
            </span>
            <span className="inline-flex items-center gap-1.5 text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: entry.colour }}
              />
              {entry.label}
            </span>
            <span className="sr-only">
              {entry.percentage}% · {count.format(entry.votes)}{" "}
              {entry.votes === 1 ? "vote" : "votes"}
              {pulse.tiedCategories.some(
                (leader) => leader.category === entry.category,
              )
                ? " · Shares the most votes"
                : ""}
            </span>
          </li>
        ))}
      </ul>

      <div
        aria-busy={pending}
        className="@container mt-4 flex flex-col items-center gap-1.5 border-t border-border-subtle pt-3 text-center text-[11px] font-medium"
      >
        <h3 className="text-sm font-semibold" id="audience-pulse-your-rating">
          What’s your take?
        </h3>
        {canRate ? (
          <div
            aria-labelledby="audience-pulse-your-rating"
            className="grid w-fit max-w-full grid-cols-2 gap-0.5 rounded-2xl border border-border-default bg-surface-1 p-0.5 @[20rem]:flex @[20rem]:rounded-full"
            role="group"
          >
            {pulse.categories.map(({ category, colour, label }) => {
              const selected = pulse.viewerRating === category;
              return (
                <Button
                  aria-pressed={selected}
                  className="h-7 rounded-full px-2 text-[11px] font-medium focus-visible:ring-offset-0"
                  disabled={pending}
                  key={category}
                  onClick={() => vote(category)}
                  style={
                    selected
                      ? { backgroundColor: colour, color: "#050505" }
                      : undefined
                  }
                  size="sm"
                  variant="ghost"
                >
                  {label}
                </Button>
              );
            })}
          </div>
        ) : releasePending ? (
          <p className="text-sm text-foreground-secondary">
            Ratings open when this title is released.
          </p>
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
            {restricted ? (
              <CommunityFeedback />
            ) : (
              "Your account can’t submit ratings."
            )}
          </p>
        )}
        {canRemove && pulse.viewerRating ? (
          <Button
            className="h-7 px-1.5 text-[11px] font-medium text-foreground-muted"
            disabled={pending}
            onClick={() => vote(null)}
            size="sm"
            variant="ghost"
          >
            Remove rating
          </Button>
        ) : null}
        {error ? (
          <p className="text-sm text-foreground" role="alert">
            <CommunityFeedback message={error} />
          </p>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </>
  );
}

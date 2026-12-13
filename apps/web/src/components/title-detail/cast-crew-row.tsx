"use client";

import { Avatar } from "@townhawll/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { SectionBlock } from "./section-block";
import type { TitleDetailPerson } from "./title-detail-types";

export interface CastCrewRowProps {
  heading: string;
  headingId: string;
  people: readonly TitleDetailPerson[];
}

export function CastCrewRow({ heading, headingId, people }: CastCrewRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({
    canLeft: false,
    canRight: false,
  });

  const updateScrollState = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const canLeft = element.scrollLeft > 4;
    const canRight =
      element.scrollLeft + element.clientWidth < element.scrollWidth - 4;
    setScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { canLeft, canRight },
    );
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(updateScrollState);
    window.addEventListener("resize", updateScrollState);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [people.length, updateScrollState]);

  function scrollByDirection(direction: -1 | 1) {
    const element = scrollRef.current;
    if (!element) return;
    const distance = Math.max(220, Math.round(element.clientWidth * 0.75));
    element.scrollBy({
      behavior: "smooth",
      left: direction * distance,
    });
  }

  if (people.length === 0) return null;

  const isScrollable = scrollState.canLeft || scrollState.canRight;

  return (
    <SectionBlock
      action={
        isScrollable ? (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              aria-label={`Scroll ${heading} left`}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              disabled={!scrollState.canLeft}
              onClick={() => scrollByDirection(-1)}
              type="button"
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
            </button>
            <button
              aria-label={`Scroll ${heading} right`}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-default bg-surface-2 text-foreground-secondary transition-colors duration-fast hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              disabled={!scrollState.canRight}
              onClick={() => scrollByDirection(1)}
              type="button"
            >
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
          </div>
        ) : null
      }
      heading={heading}
      headingId={headingId}
    >
      <div
        className="no-scrollbar -mx-1 flex snap-x snap-proximity gap-5 overflow-x-auto px-1 pb-1"
        onScroll={updateScrollState}
        ref={scrollRef}
      >
        {people.map((person) => (
          <Link
            href={`/people/${encodeURIComponent(person.personId)}`}
            className="group flex w-20 shrink-0 snap-start flex-col items-center rounded-md text-center sm:w-24"
            key={person.id}
            title={
              person.role ? `${person.name} — ${person.role}` : person.name
            }
          >
            <Avatar
              alt=""
              className="h-28 w-20 rounded-lg text-4xl text-foreground-secondary ring-1 ring-white/10 sm:h-32 sm:w-24 sm:text-5xl"
              fallback={person.name}
              imageClassName="object-top"
              src={person.imageUrl ?? null}
            />
            <p className="mt-2.5 line-clamp-2 text-xs font-medium leading-snug text-foreground group-hover:underline sm:text-sm">
              {person.name}
            </p>
            {person.role?.trim() ? (
              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-foreground-muted sm:text-xs">
                {person.role.trim()}
              </p>
            ) : null}
          </Link>
        ))}
      </div>
    </SectionBlock>
  );
}

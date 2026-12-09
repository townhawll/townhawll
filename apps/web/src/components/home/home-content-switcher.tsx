"use client";

import { cn } from "@townhawll/ui";

import type { HomeContentFocus } from "./home-types";

const FOCUS_OPTIONS: ReadonlyArray<{ label: string; value: HomeContentFocus }> =
  [
    { label: "All", value: "all" },
    { label: "Games", value: "games" },
    { label: "Screen", value: "screen" },
  ];

export interface HomeContentSwitcherProps {
  className?: string | undefined;
  onChange: (focus: HomeContentFocus) => void;
  value: HomeContentFocus;
}

export function HomeContentSwitcher({
  className,
  onChange,
  value,
}: HomeContentSwitcherProps) {
  return (
    <div
      aria-label="Content focus"
      className={cn(
        "flex items-center gap-6 border-b border-border-subtle",
        className,
      )}
      role="tablist"
    >
      {FOCUS_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            aria-selected={active}
            className={cn(
              "relative cursor-pointer pb-2.5 text-sm font-medium transition-colors duration-fast",
              active
                ? "text-foreground"
                : "text-foreground-muted hover:text-foreground-secondary",
            )}
            key={option.value}
            onClick={() => onChange(option.value)}
            role="tab"
            type="button"
          >
            <span>{option.label}</span>
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

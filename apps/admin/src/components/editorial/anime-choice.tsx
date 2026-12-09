"use client";

import { useId } from "react";

export function AnimeChoice({
  value,
  onChange,
  invalid = false,
}: {
  value: boolean | null;
  onChange: (value: boolean) => void;
  invalid?: boolean;
}) {
  const id = useId();
  return (
    <fieldset aria-describedby={invalid ? `${id}-error` : undefined}>
      <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary">
        Is it anime?
      </legend>
      <div className="grid max-w-md grid-cols-2 gap-1 rounded-lg border border-border-strong bg-surface-3 p-1">
        {([true, false] as const).map((choice) => (
          <label key={String(choice)} className="relative cursor-pointer">
            <input
              className="peer sr-only"
              type="radio"
              name={id}
              value={String(choice)}
              checked={value === choice}
              aria-invalid={invalid || undefined}
              onChange={() => onChange(choice)}
            />
            <span className="flex h-8 items-center justify-center rounded-md text-xs font-medium text-foreground-secondary peer-checked:bg-background peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground hover:text-foreground">
              {choice ? "Yes" : "No"}
            </span>
          </label>
        ))}
      </div>
      {invalid && (
        <p id={`${id}-error`} className="mt-2 text-xs text-danger">
          Choose Yes or No.
        </p>
      )}
    </fieldset>
  );
}

"use client";

import { Button } from "@townhawll/ui";

export function OptionButtons<T extends string>({
  label,
  value,
  options,
  optionLabel,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly T[];
  optionLabel: (option: T) => string;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="text-sm text-foreground-secondary">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <Button
            key={option}
            size="sm"
            variant={option === value ? "secondary" : "ghost"}
            aria-pressed={option === value}
            className={
              option === value ? "border-accent/50" : "border-border-subtle"
            }
            onClick={() => onChange(option)}
          >
            {optionLabel(option)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

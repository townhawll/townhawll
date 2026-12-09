"use client";
import {
  COUNTRY_OPTIONS,
  countryName,
} from "@townhawll/integrations/normalization";
import { EditorButton as Button, SelectField } from "./fields";

export function CountryPicker({
  label,
  codes,
  onChange,
}: Readonly<{
  label: string;
  codes: readonly string[];
  onChange: (codes: string[]) => void;
}>) {
  const selected = [...new Set(codes)];
  const options = [
    ...new Set([
      ...COUNTRY_OPTIONS.map((country) => country.code),
      ...selected,
    ]),
  ];
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1.5 text-xs font-medium text-foreground-secondary">
        {label}
      </legend>
      {selected.map((code, index) => (
        <div key={code} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <SelectField
              label={`${label} ${index + 1}`}
              hideLabel
              value={code}
              options={options.filter(
                (option) => option === code || !selected.includes(option),
              )}
              optionLabel={countryName}
              onChange={(next) =>
                onChange(selected.map((old) => (old === code ? next : old)))
              }
            />
          </div>
          <Button
            variant="ghost"
            aria-label={`Remove ${countryName(code)} from ${label.toLowerCase()}`}
            onClick={() =>
              onChange(selected.filter((country) => country !== code))
            }
          >
            Remove
          </Button>
        </div>
      ))}
      <SelectField
        label={`Add to ${label.toLowerCase()}`}
        hideLabel
        value=""
        options={[
          "",
          ...options.filter((option) => !selected.includes(option)),
        ]}
        optionLabel={(code) => (code ? countryName(code) : "Add country…")}
        onChange={(code) => {
          if (code) onChange([...selected, code]);
        }}
      />
    </fieldset>
  );
}

"use client";
import {
  AUDIO_LANGUAGES,
  audioLanguageLabel,
} from "@townhawll/integrations/normalization";
import { EditorButton as Button, SelectField } from "./fields";

/** Existing provider codes remain selectable even when outside the common choices. */
export function AudioLanguagePicker({
  label,
  codes,
  multiple = false,
  onChange,
}: Readonly<{
  label: string;
  codes: readonly string[];
  multiple?: boolean;
  onChange: (codes: string[]) => void;
}>) {
  const options = [
    ...new Set(["", ...AUDIO_LANGUAGES.map((entry) => entry.code), ...codes]),
  ];
  const optionLabel = (code: string) =>
    code ? audioLanguageLabel(code) : "Not selected";
  if (!multiple)
    return (
      <SelectField
        label={label}
        value={codes[0] ?? ""}
        options={options}
        optionLabel={optionLabel}
        onChange={(code) => onChange(code ? [code] : [])}
      />
    );
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1.5 text-xs font-medium text-foreground-secondary">
        {label}
      </legend>
      {codes.map((code, index) => (
        <div key={index} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <SelectField
              label={`${label} ${index + 1}`}
              hideLabel
              value={code}
              options={options.filter(
                (option) =>
                  option && (option === code || !codes.includes(option)),
              )}
              optionLabel={optionLabel}
              onChange={(next) =>
                onChange(codes.map((old, i) => (i === index ? next : old)))
              }
            />
          </div>
          <Button
            variant="ghost"
            aria-label={`Remove ${audioLanguageLabel(code)} from ${label.toLowerCase()}`}
            onClick={() => onChange(codes.filter((_, i) => i !== index))}
          >
            Remove
          </Button>
        </div>
      ))}
      <SelectField
        label={`Add ${label.toLowerCase()}`}
        hideLabel
        value=""
        options={options.filter((option) => !codes.includes(option))}
        optionLabel={(code) =>
          code ? audioLanguageLabel(code) : "Add language…"
        }
        onChange={(code) => {
          if (code) onChange([...codes, code]);
        }}
      />
    </fieldset>
  );
}

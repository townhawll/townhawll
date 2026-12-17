"use client";
import type { TaxonomySnapshot } from "@townhawll/content/taxonomy";
import { useId, useState, type ReactNode } from "react";
import {
  Input,
  Label,
  Button,
  Select,
  cn,
  type ButtonProps,
} from "@townhawll/ui";
import type { CandidateField } from "@townhawll/integrations/contracts";
import type { ReleaseDate } from "@townhawll/integrations/normalization";
import type {
  EditorialCandidate,
  EditorialDocument,
  EditorialEdits,
} from "@townhawll/content/editorial-contracts";
import { editorialField, missing } from "@townhawll/content/editorial";
import type { EditorialAiControls } from "./use-editorial-ai";

export interface SectionProps {
  draftId?: string;
  franchiseAi?: Pick<EditorialAiControls, "state" | "pending" | "error"> & {
    generate: () => Promise<boolean | void>;
    retryStatus?: () => void;
    disabled?: boolean;
  };
  onPrepareBiographies?: () => Promise<void>;
  biographiesPreparing?: boolean;
  contributorRequestsDisabled?: boolean;
  savingBiography?: string | undefined;
  onAddFeatured?: (
    edits: EditorialEdits,
    identity: EditorialCandidate["people"][number]["identity"],
  ) => void;
  onReviewBiography?: (
    identity: EditorialCandidate["people"][number]["identity"],
    decision: "ACCEPTED" | "REJECTED",
  ) => Promise<void>;
  enrichment?: EditorialAiControls;
  keywordEnrichment?: EditorialAiControls;
  taxonomy?: TaxonomySnapshot;
  document: EditorialDocument;
  candidate: EditorialCandidate;
  edits: EditorialEdits;
  onChange: (edits: EditorialEdits) => void;
  issuePaths?: readonly string[];
  onLoadPerson?: (
    identity: EditorialCandidate["people"][number]["identity"],
  ) => Promise<void>;
}
export const textareaClass =
  "min-h-24 w-full resize-y rounded-md border border-border-default bg-surface-1 px-2.5 py-2 text-[13px] leading-5 placeholder:text-foreground-muted focus:border-accent-hover focus:outline-2 focus:outline-offset-[-1px] focus:outline-accent-hover";
export function EditorButton({
  className,
  size = "sm",
  ...props
}: ButtonProps) {
  return (
    <Button
      {...props}
      size={size}
      className={cn(
        "gap-1.5 text-[13px] font-medium max-sm:min-h-10",
        className,
      )}
    />
  );
}
export function Field({
  label,
  help,
  hideLabel = false,
  children,
}: Readonly<{
  label: string;
  help?: string;
  hideLabel?: boolean;
  children: (id: string) => ReactNode;
}>) {
  const id = useId();
  return (
    <div className="min-w-0">
      <Label
        className={
          hideLabel
            ? "sr-only"
            : "mb-1.5 block text-xs font-medium text-foreground-secondary"
        }
        htmlFor={id}
      >
        {label}
      </Label>
      {children(id)}
      {help && (
        <p
          id={`${id}-help`}
          className="mt-1.5 text-xs leading-5 text-foreground-muted"
        >
          {help}
        </p>
      )}
    </div>
  );
}
export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  maxLength = 500,
  help,
  hideLabel,
  placeholder,
  invalid = false,
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  maxLength?: number;
  help?: string;
  hideLabel?: boolean;
  placeholder?: string;
  invalid?: boolean;
}>) {
  return (
    <Field
      label={label}
      {...(help ? { help } : {})}
      {...(hideLabel ? { hideLabel } : {})}
    >
      {(id) =>
        multiline ? (
          <textarea
            data-slot="textarea"
            className={textareaClass}
            id={id}
            aria-invalid={invalid || undefined}
            aria-describedby={help ? `${id}-help` : undefined}
            placeholder={placeholder}
            maxLength={maxLength}
            onChange={(e) => onChange(e.target.value)}
            value={value}
          />
        ) : (
          <Input
            className="h-8 px-2.5 text-[13px] max-sm:h-10"
            id={id}
            aria-invalid={invalid || undefined}
            aria-describedby={help ? `${id}-help` : undefined}
            placeholder={placeholder}
            maxLength={maxLength}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        )
      }
    </Field>
  );
}
export function NumberField({
  label,
  value,
  onChange,
  min = 0,
}: Readonly<{
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
}>) {
  return (
    <Field label={label}>
      {(id) => (
        <Input
          className="h-8 px-2.5 text-[13px] max-sm:h-10"
          id={id}
          inputMode="numeric"
          type="number"
          min={min}
          max={2147483647}
          step={1}
          placeholder="Unknown"
          value={value ?? ""}
          onChange={(e) => {
            const n = e.target.valueAsNumber;
            onChange(Number.isFinite(n) ? n : null);
          }}
        />
      )}
    </Field>
  );
}
export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  optionLabel,
  hideLabel,
}: Readonly<{
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  optionLabel?: (value: T) => string;
  hideLabel?: boolean;
}>) {
  return (
    <Field label={label} {...(hideLabel ? { hideLabel } : {})}>
      {(id) => (
        <Select
          className="h-8 px-2.5 max-sm:h-10"
          id={id}
          value={value}
          onValueChange={onChange}
          options={options.map((option) => ({
            value: option,
            label: optionLabel
              ? optionLabel(option)
              : option
                  .toLowerCase()
                  .replaceAll("_", " ")
                  .replace(/^./, (letter) => letter.toUpperCase()),
          }))}
        />
      )}
    </Field>
  );
}
export function fieldValue<T>(field: CandidateField<T>): T | null {
  return field.state === "known" ? field.value : null;
}
export function ReleaseField({
  field,
  onChange,
  source,
}: Readonly<{
  field: CandidateField<ReleaseDate>;
  onChange: (field: CandidateField<ReleaseDate>) => void;
  source: EditorialDocument["source"]["title"]["mappings"][number];
}>) {
  const date = field.state === "known" ? field.value : null;
  const [precision, setPrecision] = useState<
    "UNKNOWN" | ReleaseDate["precision"]
  >(date?.precision ?? "UNKNOWN");
  const [year, setYear] = useState<number | null>(
    date
      ? date.precision === "DAY"
        ? Number(date.date.slice(0, 4))
        : date.year
      : null,
  );
  const [part, setPart] = useState<number | null>(
    date?.precision === "MONTH"
      ? date.month
      : date?.precision === "QUARTER"
        ? date.quarter
        : null,
  );
  function update(nextYear: number | null, nextPart: number | null) {
    if (!nextYear || nextYear < 1 || nextYear > 9999) {
      onChange(missing);
      return;
    }
    if (precision === "YEAR")
      onChange(editorialField({ precision: "YEAR", year: nextYear }, source));
    else if (precision === "MONTH" && nextPart && nextPart <= 12)
      onChange(
        editorialField(
          { precision: "MONTH", year: nextYear, month: nextPart },
          source,
        ),
      );
    else if (precision === "QUARTER" && nextPart && nextPart <= 4)
      onChange(
        editorialField(
          { precision: "QUARTER", year: nextYear, quarter: nextPart },
          source,
        ),
      );
    else onChange(missing);
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField
        label="Date precision"
        value={precision}
        options={["UNKNOWN", "DAY", "MONTH", "YEAR", "QUARTER"] as const}
        onChange={(value) => {
          setPrecision(value);
          setYear(null);
          setPart(null);
          onChange(missing);
        }}
      />
      {precision === "DAY" ? (
        <Field label="Release date">
          {(id) => (
            <Input
              className="h-8 px-2.5 text-[13px] max-sm:h-10"
              id={id}
              type="date"
              value={date?.precision === "DAY" ? date.date : ""}
              onChange={(e) =>
                onChange(
                  e.target.value
                    ? editorialField(
                        { precision: "DAY", date: e.target.value },
                        source,
                      )
                    : missing,
                )
              }
            />
          )}
        </Field>
      ) : precision !== "UNKNOWN" ? (
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="Year"
            min={1}
            value={year}
            onChange={(n) => {
              setYear(n);
              update(n, part);
            }}
          />
          {precision !== "YEAR" && (
            <NumberField
              label={precision === "QUARTER" ? "Quarter (1–4)" : "Month (1–12)"}
              min={1}
              value={part}
              onChange={(n) => {
                setPart(n);
                update(year, n);
              }}
            />
          )}
        </div>
      ) : (
        <p className="self-end py-2 text-xs text-foreground-muted">
          Release date unknown
        </p>
      )}
    </div>
  );
}
export function SectionHeading({
  title,
  description,
}: Readonly<{ title: string; description?: string }>) {
  return (
    <header className="mb-5">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {description && (
        <p className="mt-1 text-xs leading-5 text-foreground-muted">
          {description}
        </p>
      )}
    </header>
  );
}
export function Group({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-medium text-foreground-secondary">{title}</h3>
      {children}
    </section>
  );
}

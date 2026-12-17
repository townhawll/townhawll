"use client";

import { Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Button, Input, Select } from "@townhawll/ui";
import type { CatalogueEntityKind } from "@townhawll/content/catalogue-edit-contracts";
import { franchiseNameKey } from "@townhawll/content/editorial";
import { ManualFranchiseChoice } from "../editorial/manual-franchise-choice";
import { OptionButtons } from "./option-buttons";

type Release =
  | { precision: "DAY"; date: string }
  | { precision: "YEAR"; year: number }
  | { precision: "MONTH"; year: number; month: number }
  | { precision: "QUARTER"; year: number; quarter: number };
type Value =
  string | number | boolean | null | undefined | readonly string[] | Release;
export function isValueList(value: Value): value is readonly string[] {
  return Array.isArray(value);
}

function fieldText(value: Value) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}
export type Values = Record<string, Value>;
export type Field = {
  key: string;
  label: string;
  help?: string;
  kind?:
    | "text"
    | "long"
    | "number"
    | "checkbox"
    | "date"
    | "release"
    | "codes"
    | "boolean"
    | "choices"
    | "options";
  options?: readonly string[];
  entity?: CatalogueEntityKind;
  nameKey?: string;
  required?: boolean;
};
export type EditableRow = { key: string; values: Values; isNew?: true };
type Entity = { id: string; name: string; detail?: string; type?: string };
const inputClass =
  "min-h-9 w-full rounded-md border border-border-default bg-surface-1 px-2 py-1.5 text-sm disabled:opacity-80";
const unknownOption = { value: "__unknown__", label: "Unknown" };

export function readable(value: string) {
  const words: Record<string, string> = {
    DLC: "DLC",
    MMO: "MMO",
    MACOS: "macOS",
    FLATRATE: "Subscription",
    ADS: "With ads",
  };
  return (
    words[value] ??
    value
      .toLowerCase()
      .split("_")
      .map((part, index) =>
        index ? part : part.charAt(0).toUpperCase() + part.slice(1),
      )
      .join(" ")
  );
}

function releaseLabel(value: Value) {
  if (!value || typeof value !== "object" || !("precision" in value))
    return typeof value === "string" ? value : "";
  if (value.precision === "DAY") return value.date;
  if (value.precision === "MONTH")
    return `${value.year}-${String(value.month).padStart(2, "0")}`;
  if (value.precision === "QUARTER") return `${value.year}-Q${value.quarter}`;
  return String(value.year);
}

export function parseRelease(value: string): Release | string | null {
  const date = value.trim();
  if (!date) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return { precision: "DAY", date };
  if (/^\d{4}-\d{2}$/.test(date))
    return {
      precision: "MONTH",
      year: Number(date.slice(0, 4)),
      month: Number(date.slice(-2)),
    };
  if (/^\d{4}-Q[1-4]$/i.test(date))
    return {
      precision: "QUARTER",
      year: Number(date.slice(0, 4)),
      quarter: Number(date.slice(-1)),
    };
  if (/^\d{4}$/.test(date)) return { precision: "YEAR", year: Number(date) };
  return date;
}

function EntityPicker({
  field,
  values,
  endpoint,
  searchEntities,
  disabled,
  onChange,
}: {
  field: Field;
  values: Values;
  endpoint: string;
  searchEntities?: (
    kind: string,
    query: string,
    signal: AbortSignal,
  ) => Promise<Entity[]>;
  disabled: boolean;
  onChange: (values: Values) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; items?: Entity[] }>({
    query: "",
  });
  const id = useId();
  const nameKey = field.nameKey ?? "name";
  const name =
    fieldText(values[nameKey]) ||
    (values[field.key] ? "Selected catalogue record" : "");
  const search = query.trim();
  const franchise = field.entity === "franchise";
  const wide =
    franchise || field.entity === "title" || field.entity === "person";
  const searchKey = franchiseNameKey(search);
  const canAddManual =
    franchise &&
    result.query === search &&
    result.items &&
    search.length <= 100 &&
    searchKey.length >= 2 &&
    !result.items.some((item) => franchiseNameKey(item.name) === searchKey);
  useEffect(() => {
    if (!open || search.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        kind: field.entity ?? "",
        q: search,
      });
      const request = searchEntities
        ? searchEntities(field.entity ?? "", search, controller.signal)
        : fetch(`${endpoint}?${params}`, { signal: controller.signal }).then(
            async (response) => {
              if (!response.ok) throw new Error();
              const body = (await response.json()) as { data: Entity[] };
              return body.data;
            },
          );
      void request
        .then((items) => {
          if (!controller.signal.aborted) setResult({ query: search, items });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query: search });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, field.entity, open, search, searchEntities]);
  return (
    <div
      className={
        wide
          ? "min-w-0 space-y-1.5 text-sm sm:col-span-full"
          : "min-w-0 space-y-1.5 text-sm"
      }
    >
      <span id={id} className="text-foreground-secondary">
        {field.label}
      </span>
      <div className="flex min-h-9 items-center gap-2">
        {name && <span className="min-w-0 flex-1 break-words">{name}</span>}
        {franchise && values.type && (
          <span className="text-xs text-foreground-secondary">
            {readable(fieldText(values.type))}
            {values.manualFranchise ? " · New" : ""}
          </span>
        )}
        {!disabled && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open
              ? "Close"
              : name
                ? "Change"
                : `Find ${field.label.toLowerCase()}`}
          </Button>
        )}
        {disabled && !name && (
          <span className="text-foreground-muted">None</span>
        )}
      </div>
      {open && !disabled && (
        <div className="space-y-2 rounded-md border border-border-default bg-surface-1 p-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2 top-2.5 size-4 text-foreground-muted"
              aria-hidden="true"
            />
            <Input
              className="pl-8"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-labelledby={id}
              placeholder="Search by name"
              autoFocus
              maxLength={120}
            />
          </div>
          {search.length >= 2 &&
            (result.query !== search ? (
              <p role="status" className="text-foreground-muted">
                Searching…
              </p>
            ) : result.items?.length ? (
              <ul className="max-h-48 space-y-0.5 overflow-auto">
                {result.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1.5 text-left hover:bg-surface-2"
                      onClick={() => {
                        onChange({
                          ...values,
                          [field.key]: item.id,
                          [nameKey]: item.name,
                          ...(franchise && {
                            manualFranchise: false,
                            type: item.type,
                          }),
                        });
                        setOpen(false);
                        setQuery("");
                      }}
                    >
                      {item.name}
                      {item.detail && (
                        <span className="ml-2 text-xs text-foreground-muted">
                          {item.detail}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status" className="text-foreground-muted">
                {result.items
                  ? "No matching records."
                  : "The search could not be completed. Try again."}
              </p>
            ))}
          {canAddManual && (
            <ManualFranchiseChoice
              key={search}
              name={search}
              buttons
              onAdd={(type) => {
                onChange({
                  ...values,
                  [field.key]: undefined,
                  [nameKey]: search,
                  type,
                  manualFranchise: true,
                });
                setOpen(false);
                setQuery("");
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

export function CatalogueFields({
  fields,
  values,
  endpoint,
  searchEntities,
  disabled,
  onChange,
}: {
  fields: readonly Field[];
  values: Values;
  endpoint: string;
  searchEntities?: (
    kind: string,
    query: string,
    signal: AbortSignal,
  ) => Promise<Entity[]>;
  disabled: boolean;
  onChange: (values: Values) => void;
}) {
  const fieldGroupId = useId();
  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((field) => {
        if (field.entity)
          return (
            <EntityPicker
              key={field.key}
              {...{
                field,
                values,
                endpoint,
                ...(searchEntities && { searchEntities }),
                disabled,
                onChange,
              }}
            />
          );
        const value = values[field.key];
        const help =
          field.help ??
          (field.kind === "codes"
            ? "Separate multiple codes with commas."
            : undefined);
        const helpId = help ? `${fieldGroupId}-${field.key}-help` : undefined;
        const change = (next: Value) =>
          onChange({ ...values, [field.key]: next });
        const text =
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : "";
        if (field.kind === "choices")
          return (
            <div key={field.key} className="sm:col-span-full">
              <OptionButtons
                label={field.label}
                value={text}
                options={field.options ?? []}
                optionLabel={readable}
                disabled={disabled}
                onChange={change}
              />
            </div>
          );
        if (field.kind === "options") {
          const selected = isValueList(value) ? value : [];
          return (
            <fieldset
              key={field.key}
              disabled={disabled}
              className="space-y-2 text-sm"
            >
              <legend className="text-foreground-secondary">
                {field.label}
              </legend>
              <div className="flex flex-wrap gap-x-3 gap-y-2">
                {field.options?.map((option) => (
                  <label key={option} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={selected.includes(option)}
                      onChange={(event) =>
                        change(
                          event.target.checked
                            ? [...selected, option]
                            : selected.filter((item) => item !== option),
                        )
                      }
                    />
                    {readable(option)}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        }
        return (
          <label
            key={field.key}
            className={`grid content-start gap-1.5 text-sm ${field.kind === "long" ? "sm:col-span-2 lg:col-span-3" : ""}`}
          >
            <span
              className="text-foreground-secondary"
              id={`${fieldGroupId}-${field.key}-label`}
            >
              {field.label}
            </span>
            {field.kind === "long" ? (
              <textarea
                className={inputClass}
                aria-labelledby={`${fieldGroupId}-${field.key}-label`}
                aria-describedby={helpId}
                rows={4}
                value={text}
                disabled={disabled}
                onChange={(event) => change(event.target.value)}
              />
            ) : field.kind === "checkbox" ? (
              <input
                className="mt-1 size-4"
                type="checkbox"
                aria-labelledby={`${fieldGroupId}-${field.key}-label`}
                aria-describedby={helpId}
                checked={value === true}
                disabled={disabled}
                onChange={(event) => change(event.target.checked)}
              />
            ) : field.kind === "boolean" ? (
              <Select
                aria-label={field.label}
                value={
                  typeof value === "boolean"
                    ? String(value)
                    : unknownOption.value
                }
                disabled={disabled}
                options={[
                  unknownOption,
                  { value: "true", label: "Yes" },
                  { value: "false", label: "No" },
                ]}
                onValueChange={(next) =>
                  change(next === unknownOption.value ? null : next === "true")
                }
              />
            ) : field.options ? (
              <Select
                aria-label={field.label}
                value={text || (field.required ? "" : unknownOption.value)}
                disabled={disabled}
                options={[
                  ...(field.required ? [] : [unknownOption]),
                  ...field.options.map((value) => ({
                    value,
                    label: readable(value),
                  })),
                ]}
                onValueChange={(next) =>
                  change(next === unknownOption.value ? null : next)
                }
              />
            ) : (
              <Input
                aria-labelledby={`${fieldGroupId}-${field.key}-label`}
                aria-describedby={helpId}
                type={
                  field.kind === "number" || field.kind === "date"
                    ? field.kind
                    : "text"
                }
                min={field.kind === "number" ? 0 : undefined}
                disabled={disabled}
                value={
                  field.kind === "release"
                    ? releaseLabel(value)
                    : field.kind === "codes" && isValueList(value)
                      ? value.join(", ")
                      : text
                }
                placeholder={
                  field.kind === "release"
                    ? "YYYY-MM-DD, YYYY-MM, YYYY-Q1 or YYYY"
                    : field.kind === "codes"
                      ? "Comma-separated codes"
                      : undefined
                }
                onChange={(event) => change(event.target.value)}
              />
            )}
            {help && (
              <span id={helpId} className="text-xs text-foreground-secondary">
                {help}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}

export function CatalogueRows({
  rows,
  fields,
  endpoint,
  searchEntities,
  disabled,
  addLabel,
  layout,
  renderPortrait,
  renderExtra,
  rowSummary,
  rowDetail,
  onChange,
}: {
  rows: readonly EditableRow[];
  fields: readonly Field[];
  endpoint: string;
  searchEntities?: (
    kind: string,
    query: string,
    signal: AbortSignal,
  ) => Promise<Entity[]>;
  disabled: boolean;
  addLabel: string;
  layout?: "people" | "relationships" | undefined;
  renderPortrait?: ((values: Values) => ReactNode) | undefined;
  renderExtra?: ((values: Values) => ReactNode) | undefined;
  rowSummary?: ((values: Values) => string | undefined) | undefined;
  rowDetail?: ((values: Values) => string | undefined) | undefined;
  onChange: (rows: EditableRow[]) => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const detailId = useId();
  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const { values } = row;
        const name =
          values.name ??
          values.personName ??
          values.companyName ??
          values.targetTitleName ??
          values.platformName ??
          values.watchProviderName;
        const role =
          values.role ?? values.job ?? values.characterName ?? values.type;
        const season = fieldText(values.seasonNumber);
        const label =
          rowSummary?.(values) ||
          [
            fieldText(name) ||
              (season
                ? `Season ${season}`
                : readable(fieldText(values.platform))) ||
              "New entry",
            readable(fieldText(role)),
            readable(fieldText(values.tier)),
          ]
            .filter(Boolean)
            .join(" · ");
        const detail = rowDetail?.(values);
        const visibleFields =
          layout === "people" && values.personId
            ? fields.filter((field) => {
                if (field.key === "characterName")
                  return (
                    values.type === "CAST" || Boolean(values.characterName)
                  );
                if (field.key === "job" || field.key === "department")
                  return values.type !== "CAST" || Boolean(values[field.key]);
                return true;
              })
            : fields;
        const editor = (
          <>
            <CatalogueFields
              fields={visibleFields}
              {...{
                endpoint,
                ...(searchEntities && { searchEntities }),
                disabled,
              }}
              values={values}
              onChange={(next) =>
                onChange(
                  rows.map((item) =>
                    item.key === row.key ? { ...item, values: next } : item,
                  ),
                )
              }
            />
            {renderExtra?.(values)}
            {!disabled && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${label}`}
                onClick={() =>
                  onChange(rows.filter((item) => item.key !== row.key))
                }
              >
                <Trash2 className="size-4" aria-hidden="true" /> Remove
              </Button>
            )}
          </>
        );
        if (layout) {
          const open = expanded === row.key;
          const heading =
            fieldText(name) ||
            (layout === "people" ? "New contributor" : "New relationship");
          const subtitle = [
            fieldText(values.characterName) ||
              fieldText(values.job) ||
              readable(fieldText(values.role ?? values.type)),
            typeof values.featuredOrder === "number" ? "Featured" : "",
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <article
              key={row.key}
              className="min-w-0 rounded-md border border-border-subtle bg-surface-1"
            >
              <div className="flex min-w-0 items-center gap-3 p-3">
                {renderPortrait?.(values)}
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{heading}</p>
                  {subtitle && (
                    <p className="mt-0.5 break-words text-xs text-foreground-secondary">
                      {subtitle}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant={open ? "secondary" : "ghost"}
                  aria-expanded={open}
                  aria-controls={open ? `${detailId}-${row.key}` : undefined}
                  aria-label={`${open ? "Close" : disabled ? "View" : "Edit"} ${heading}`}
                  onClick={() => setExpanded(open ? undefined : row.key)}
                >
                  {open ? "Close" : disabled ? "View" : "Edit"}
                </Button>
              </div>
              {open && (
                <div
                  id={`${detailId}-${row.key}`}
                  className="grid min-w-0 gap-4 border-t border-border-subtle p-3 sm:p-4"
                >
                  {editor}
                </div>
              )}
            </article>
          );
        }
        return (
          <details
            key={row.key}
            open={row.isNew}
            className="space-y-3 rounded-md border border-border-subtle p-3"
          >
            <summary className="cursor-pointer">
              <span className="text-sm font-medium">{label}</span>
              {detail && (
                <span className="ml-2 text-xs text-foreground-secondary">
                  {detail}
                </span>
              )}
            </summary>
            {editor}
          </details>
        );
      })}
      {!rows.length && (
        <p className="text-sm text-foreground-secondary">
          Nothing has been added here yet.
        </p>
      )}
      {!disabled && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            const key = crypto.randomUUID();
            if (layout) setExpanded(key);
            onChange([
              ...rows,
              {
                key,
                isNew: true,
                values: Object.fromEntries(
                  fields
                    .filter((field) => field.options && field.required)
                    .map((field) => [field.key, field.options?.[0]]),
                ),
              },
            ]);
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {addLabel}
        </Button>
      )}
    </div>
  );
}

"use client";

import { Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button, Input } from "@townhawll/ui";
import type { CatalogueEntityKind } from "@townhawll/content/catalogue-edit-contracts";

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
  kind?:
    | "text"
    | "long"
    | "number"
    | "checkbox"
    | "date"
    | "release"
    | "codes"
    | "boolean"
    | "options";
  options?: readonly string[];
  entity?: CatalogueEntityKind;
  nameKey?: string;
  required?: boolean;
};
export type EditableRow = { key: string; values: Values; isNew?: true };
type Entity = { id: string; name: string; detail?: string };
const inputClass =
  "min-h-9 w-full rounded-md border border-border-default bg-surface-1 px-2 py-1.5 text-sm disabled:opacity-80";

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
  disabled,
  onChange,
}: {
  field: Field;
  values: Values;
  endpoint: string;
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
  useEffect(() => {
    if (!open || search.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        kind: field.entity ?? "",
        q: search,
      });
      void fetch(`${endpoint}?${params}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          const body = (await response.json()) as { data: Entity[] };
          if (!controller.signal.aborted)
            setResult({ query: search, items: body.data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ query: search });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, field.entity, open, search]);
  return (
    <div className="space-y-1.5 text-sm">
      <span id={id} className="text-foreground-secondary">
        {field.label}
      </span>
      <div className="flex min-h-9 items-center gap-2">
        {name && <span className="min-w-0 flex-1 break-words">{name}</span>}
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
      {open && (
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
        </div>
      )}
    </div>
  );
}

export function CatalogueFields({
  fields,
  values,
  endpoint,
  disabled,
  onChange,
}: {
  fields: readonly Field[];
  values: Values;
  endpoint: string;
  disabled: boolean;
  onChange: (values: Values) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((field) => {
        if (field.entity)
          return (
            <EntityPicker
              key={field.key}
              {...{ field, values, endpoint, disabled, onChange }}
            />
          );
        const value = values[field.key];
        const change = (next: Value) =>
          onChange({ ...values, [field.key]: next });
        const text =
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : "";
        const options = field.options?.map((option) => (
          <option key={option} value={option}>
            {readable(option)}
          </option>
        ));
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
            <span className="text-foreground-secondary">{field.label}</span>
            {field.kind === "long" ? (
              <textarea
                className={inputClass}
                rows={4}
                value={text}
                disabled={disabled}
                onChange={(event) => change(event.target.value)}
              />
            ) : field.kind === "checkbox" ? (
              <input
                className="mt-1 size-4"
                type="checkbox"
                checked={value === true}
                disabled={disabled}
                onChange={(event) => change(event.target.checked)}
              />
            ) : field.kind === "boolean" ? (
              <select
                className={inputClass}
                value={typeof value === "boolean" ? String(value) : ""}
                disabled={disabled}
                onChange={(event) =>
                  change(
                    event.target.value ? event.target.value === "true" : null,
                  )
                }
              >
                <option value="">Unknown</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : field.options ? (
              <select
                className={inputClass}
                value={text}
                disabled={disabled}
                onChange={(event) => change(event.target.value || null)}
              >
                {!field.required && <option value="">Unknown</option>}
                {options}
              </select>
            ) : (
              <Input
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
  disabled,
  addLabel,
  onChange,
}: {
  rows: readonly EditableRow[];
  fields: readonly Field[];
  endpoint: string;
  disabled: boolean;
  addLabel: string;
  onChange: (rows: EditableRow[]) => void;
}) {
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
        const label = [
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
        return (
          <details
            key={row.key}
            open={row.isNew}
            className="space-y-3 rounded-md border border-border-subtle p-3"
          >
            <summary className="cursor-pointer text-sm font-medium">
              {label}
            </summary>
            <CatalogueFields
              {...{ fields, endpoint, disabled }}
              values={row.values}
              onChange={(values) =>
                onChange(
                  rows.map((item) =>
                    item.key === row.key ? { ...item, values } : item,
                  ),
                )
              }
            />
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
                <Trash2 className="size-4" aria-hidden="true" />
                Remove
              </Button>
            )}
          </details>
        );
      })}
      {!rows.length && (
        <p className="text-sm text-foreground-secondary">No entries.</p>
      )}
      {!disabled && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            onChange([
              ...rows,
              {
                key: crypto.randomUUID(),
                isNew: true,
                values: Object.fromEntries(
                  fields
                    .filter((field) => field.options && field.required)
                    .map((field) => [field.key, field.options?.[0]]),
                ),
              },
            ])
          }
        >
          <Plus className="size-4" aria-hidden="true" />
          {addLabel}
        </Button>
      )}
    </div>
  );
}

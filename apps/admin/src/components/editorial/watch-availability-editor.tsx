"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import {
  COUNTRY_OPTIONS,
  countryName,
  selectableCountryCode,
} from "@townhawll/integrations/normalization";
import {
  editorialField,
  values,
  watchUrlError,
} from "@townhawll/content/editorial";
import { watchAccessTypeSchema } from "@townhawll/integrations/catalogue-candidates";
import type { WatchProviderOption } from "@townhawll/content/editorial-contracts";
import {
  EditorButton as Button,
  TextField,
  SelectField,
  type SectionProps,
} from "./fields";

function WatchUrlField({
  name,
  value,
  onChange,
}: Readonly<{
  name: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
}>) {
  const error = watchUrlError(name, value);
  return (
    <TextField
      label="Watch URL (optional)"
      placeholder="https://…"
      value={value ?? ""}
      maxLength={2048}
      onChange={onChange}
      invalid={!!error}
      {...(error ? { help: error } : {})}
    />
  );
}
export function WatchAvailabilityEditor({
  document,
  candidate,
  edits,
  onChange,
  watchProviderOptions = [],
}: SectionProps & { watchProviderOptions?: readonly WatchProviderOption[] }) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(8);
  const [adding, setAdding] = useState(false);
  const [providerId, setProviderId] = useState("");
  const [region, setRegion] = useState("IN");
  const [accessType, setAccessType] =
    useState<
      (typeof watchAccessTypeSchema.enum)[keyof typeof watchAccessTypeSchema.enum]
    >("SUBSCRIPTION");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const providers = values(candidate.watchProviders);
  const manual = edits.manualWatchProviders ?? [];
  const source = document.source.title.mappings[0]!;
  function updateProvider(
    index: number,
    patch: Partial<(typeof providers)[number]>,
  ) {
    onChange({
      ...edits,
      changes: {
        ...edits.changes,
        watchProviders: editorialField(
          providers.map((row, i) => (i === index ? { ...row, ...patch } : row)),
          source,
        ),
      },
    });
  }
  function add() {
    const provider = watchProviderOptions.find(
      (option) => option.id === providerId,
    );
    if (!provider || !selectableCountryCode(region)) {
      setError("Choose an existing provider and a country.");
      return;
    }
    const invalid = watchUrlError(provider.name, url);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (
      manual.some(
        (row) =>
          row.watchProviderId === providerId &&
          row.regionCode === region &&
          row.accessType === accessType,
      )
    ) {
      setError("This provider, region and access type are already added.");
      return;
    }
    onChange({
      ...edits,
      manualWatchProviders: [
        ...manual,
        {
          watchProviderId: providerId,
          regionCode: region,
          accessType,
          watchUrl: url.trim() || null,
        },
      ],
    });
    setAdding(false);
    setFilter("");
    setLimit(Math.max(8, manual.length + 1));
    setUrl("");
    setProviderId("");
    setError(null);
  }
  const rows = [
    ...manual.map((row, index) => ({
      kind: "manual" as const,
      row,
      index,
      name:
        watchProviderOptions.find((option) => option.id === row.watchProviderId)
          ?.name ?? "Unavailable provider",
    })),
    ...providers.map((row, index) => ({
      kind: "provider" as const,
      row,
      index,
      name: row.name,
    })),
  ].filter((entry) =>
    `${entry.name} ${countryName(entry.row.regionCode)} ${entry.row.regionCode}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  return (
    <section aria-label="Watch availability" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium">Watch availability</h3>
        <Button
          variant="secondary"
          disabled={!watchProviderOptions.length || manual.length >= 100}
          aria-expanded={adding}
          onClick={() => {
            setAdding(!adding);
            setError(null);
          }}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add provider
        </Button>
      </div>
      {!watchProviderOptions.length && (
        <p className="text-xs text-foreground-muted">
          No canonical watch providers are available to add yet. You can still
          edit provider suggestions below.
        </p>
      )}
      {adding && (
        <div className="space-y-3 rounded-md border border-border-default bg-surface-1 p-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,1fr)_9rem]">
            <SelectField
              label="Watch provider"
              value={providerId}
              options={["", ...watchProviderOptions.map((option) => option.id)]}
              optionLabel={(id) =>
                watchProviderOptions.find((option) => option.id === id)?.name ??
                "Choose provider"
              }
              onChange={setProviderId}
            />
            <SelectField
              label="Country"
              value={region}
              options={COUNTRY_OPTIONS.map((country) => country.code)}
              optionLabel={countryName}
              onChange={setRegion}
            />
            <SelectField
              label="Access"
              value={accessType}
              options={watchAccessTypeSchema.options}
              onChange={setAccessType}
            />
          </div>
          <WatchUrlField
            name={
              watchProviderOptions.find((option) => option.id === providerId)
                ?.name ?? "Provider"
            }
            value={url}
            onChange={setUrl}
          />
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              disabled={!providerId || manual.length >= 100}
              onClick={add}
            >
              Add availability
            </Button>
          </div>
        </div>
      )}
      {!!rows.length && (
        <div className="max-w-xs">
          <TextField
            label="Filter watch availability"
            hideLabel
            placeholder="Provider or region…"
            value={filter}
            onChange={(value) => {
              setFilter(value);
              setLimit(8);
            }}
          />
        </div>
      )}
      {rows.slice(0, limit).map((entry) => (
        <div
          key={`${entry.kind}:${entry.index}`}
          className="space-y-2 border-b border-border-subtle pb-3"
        >
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {entry.name}
              <span className="ml-2 text-[11px] font-normal text-foreground-muted">
                {countryName(entry.row.regionCode)}
                {entry.kind === "manual" ? " · Added by editor" : ""}
              </span>
            </p>
            <div className="w-32">
              <SelectField
                label={`Access for ${entry.name} in ${countryName(entry.row.regionCode)}`}
                hideLabel
                value={entry.row.accessType}
                options={watchAccessTypeSchema.options}
                onChange={(next) =>
                  entry.kind === "provider"
                    ? updateProvider(entry.index, { accessType: next })
                    : onChange({
                        ...edits,
                        manualWatchProviders: manual.map((row, i) =>
                          i === entry.index
                            ? { ...row, accessType: next }
                            : row,
                        ),
                      })
                }
              />
            </div>
            <Button
              variant="ghost"
              className="px-1.5"
              aria-label={`Remove ${entry.name} in ${countryName(entry.row.regionCode)}`}
              onClick={() =>
                entry.kind === "provider"
                  ? onChange({
                      ...edits,
                      changes: {
                        ...edits.changes,
                        watchProviders: editorialField(
                          providers.filter((_, i) => i !== entry.index),
                          source,
                        ),
                      },
                    })
                  : onChange({
                      ...edits,
                      manualWatchProviders: manual.filter(
                        (_, i) => i !== entry.index,
                      ),
                    })
              }
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <WatchUrlField
            name={entry.name}
            value={entry.row.watchUrl}
            onChange={(watchUrl) =>
              entry.kind === "provider"
                ? updateProvider(entry.index, { watchUrl })
                : onChange({
                    ...edits,
                    manualWatchProviders: manual.map((row, i) =>
                      i === entry.index ? { ...row, watchUrl } : row,
                    ),
                  })
            }
          />
        </div>
      ))}
      {rows.length > limit && (
        <Button variant="secondary" onClick={() => setLimit(limit + 8)}>
          Show more
        </Button>
      )}
      {!rows.length && (
        <p className="text-xs text-foreground-muted">
          {filter
            ? "No matching availability entries."
            : "No supported India availability reported."}
        </p>
      )}
    </section>
  );
}

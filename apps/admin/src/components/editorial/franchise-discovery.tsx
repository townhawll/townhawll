"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@townhawll/ui";
import {
  editorialField,
  values,
  franchiseEvidence,
  franchiseNameKey,
} from "@townhawll/content/editorial";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { franchiseTypeSchema } from "@townhawll/integrations/catalogue-candidates";
import {
  EditorButton as Button,
  SelectField,
  TextField,
  type SectionProps,
} from "./fields";
import {
  franchiseAdaptation,
  franchiseMembers,
  lookupFranchiseSpinOff,
  searchFranchises,
} from "../../lib/franchise-actions";
import type { EditorialAiState } from "@townhawll/ai/title-proposal";
import { ManualFranchiseChoice } from "./manual-franchise-choice";

function SpinOffLead({
  draftId,
  lead,
  onDismiss,
}: {
  draftId: string;
  lead: NonNullable<EditorialAiState["franchiseSpinOffs"]>[number];
  onDismiss: () => void;
}) {
  const [matches, setMatches] =
    useState<Awaited<ReturnType<typeof lookupFranchiseSpinOff>>>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  async function verify() {
    setLoading(true);
    setFailed(false);
    try {
      setMatches(
        await lookupFranchiseSpinOff(draftId, {
          title: lead.title,
          type: lead.type,
          year: lead.year,
        }),
      );
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  return (
    <li className="space-y-1">
      <p>
        <strong>{lead.title}</strong>
        {lead.year ? ` (${lead.year})` : ""} ·{" "}
        {lead.type === "MOVIE"
          ? "Movie"
          : lead.type === "SERIES"
            ? "Series"
            : "Game"}
      </p>
      <p>
        {lead.direction === "SPIN_OFF_OF_THIS"
          ? "Possible spin-off from this franchise"
          : "Possible original title"}
      </p>
      <p className="text-foreground-muted">{lead.rationale}</p>
      <Button
        size="sm"
        variant="ghost"
        disabled={loading}
        onClick={() => void verify()}
      >
        {loading ? "Looking up title…" : "Look up title"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Dismiss ${lead.title}`}
        onClick={onDismiss}
      >
        Dismiss
      </Button>
      {failed && <p role="alert">Provider lookup failed. Try again.</p>}
      {matches?.length === 0 && (
        <p role="status">No exact provider title match.</p>
      )}
      {matches?.map(({ identity, title, year }) => (
        <p key={providerIdentityKey(identity)}>
          {title}
          {year ? ` (${year})` : ""} · {providerIdentityKey(identity)}
        </p>
      ))}
      {!!matches?.length && (
        <p className="text-foreground-muted">
          Provider matches identify the title. Review the spin-off connection
          separately.
        </p>
      )}
    </li>
  );
}

function Members({ id, group }: { id: string; group: string }) {
  const [rows, setRows] =
    useState<Awaited<ReturnType<typeof franchiseMembers>>>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    void franchiseMembers(id, group).then(
      (result) => {
        if (active) setRows(result);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, group, attempt]);
  if (error)
    return (
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setError(false);
          retry(attempt + 1);
        }}
      >
        Retry related titles
      </Button>
    );
  if (!rows) return <p role="status">Checking related titles…</p>;

  return (
    <div>
      {rows.mappedName && <p>Mapped catalogue franchise · {rows.mappedName}</p>}
      {rows.possibleGroups.map((group) => (
        <p key={group.id}>
          Possible catalogue match · {group.name} ({group.type})
        </p>
      ))}
      {!rows.titles.length && <p>No other titles returned by the provider.</p>}
      <ul className="space-y-1">
        {rows.titles.map((row) => (
          <li key={row.id}>
            {row.name}{" "}
            <span className="text-foreground-muted">
              ·{" "}
              {row.status === "No provider mapping"
                ? "No TownHawll match"
                : row.status}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FranchiseDiscovery({
  document,
  candidate,
  edits,
  onChange,
  draftId,
  franchiseAi,
}: SectionProps) {
  const groups = values(document.source.franchises);
  const { namedContinuities, gameAdaptation } = franchiseEvidence(
    document.source,
  );
  const selected = values(candidate.franchises);
  const [query, setQuery] = useState("");
  const [results, setResults] =
    useState<Awaited<ReturnType<typeof searchFranchises>>>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const [expanded, expand] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const availableGroups = groups.filter(
    ({ identity }) =>
      !selected.some(
        (row) =>
          providerIdentityKey(row.identity) === providerIdentityKey(identity),
      ),
  );
  function updateProviderSelections(franchises: typeof selected) {
    onChange({
      ...edits,
      changes: {
        ...edits.changes,
        franchises: editorialField(
          franchises,
          document.source.title.mappings[0]!,
        ),
      },
    });
  }
  const canonical = edits.catalogueFranchises ?? [];
  const external = edits.externalFranchises ?? [];
  const manual = edits.manualFranchises ?? [];
  const searchedName = query.trim();
  const searchedKey = franchiseNameKey(searchedName);
  const canAddManual =
    results &&
    searchedKey.length >= 2 &&
    manual.length < 10 &&
    ![
      ...results.catalogue,
      ...(results.provider ?? []),
      ...groups,
      ...selected,
      ...external,
      ...canonical,
      ...manual,
    ].some(({ name }) => franchiseNameKey(name) === searchedKey);
  const [adaptation, setAdaptation] = useState<
    Awaited<ReturnType<typeof franchiseAdaptation>> | "failed"
  >();
  const availableAdaptations = Array.isArray(adaptation)
    ? adaptation.filter(
        ({ group }) =>
          !external.some(
            (row) =>
              providerIdentityKey(row.identity) ===
              providerIdentityKey(group.identity),
          ),
      )
    : [];
  useEffect(() => {
    if (!draftId || !gameAdaptation) return;
    let active = true;
    void franchiseAdaptation(draftId).then(
      (result) => {
        if (active) setAdaptation(result);
      },
      () => {
        if (active) setAdaptation("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [draftId, gameAdaptation]);
  async function search(name: string) {
    if (!draftId || name.trim().length < 2) return;
    const ticket = ++sequence.current;
    setQuery(name);
    setBusy(true);
    setFailed(false);
    setResults(undefined);
    try {
      const rows = await searchFranchises(draftId, name);
      if (ticket === sequence.current) setResults(rows);
    } catch {
      if (ticket === sequence.current) setFailed(true);
    } finally {
      if (ticket === sequence.current) setBusy(false);
    }
  }
  function lookUpFranchise(name: string) {
    searchInput.current?.focus();
    void search(name);
  }
  const aiState = franchiseAi?.state;
  const running =
    !aiState?.stale &&
    (aiState?.status === "RUNNING" || aiState?.status === "PENDING");
  const [requesting, setRequesting] = useState(false);
  const [startError, setStartError] = useState(false);
  async function findMore() {
    if (!franchiseAi || requesting) return;
    setRequesting(true);
    setStartError(false);
    try {
      setStartError((await franchiseAi.generate()) === false);
    } catch {
      setStartError(true);
    } finally {
      setRequesting(false);
    }
  }
  const dismissed = new Set(edits.dismissedFranchiseLeads);
  function dismiss(key: string) {
    onChange({ ...edits, dismissedFranchiseLeads: [...dismissed, key] });
  }
  const franchiseLeads = aiState?.stale
    ? undefined
    : aiState?.franchiseSuggestions;
  const providerAdaptationNames = new Set(
    Array.isArray(adaptation)
      ? adaptation.map(({ group }) => franchiseNameKey(group.name))
      : [],
  );
  const suggestions = franchiseLeads
    ?.filter(
      (lead) =>
        lead.scope !== "PROPERTY" ||
        !providerAdaptationNames.has(franchiseNameKey(lead.name)),
    )
    .map((lead) => ({
      ...lead,
      key: `franchise:${franchiseNameKey(lead.name)}`,
    }))
    .filter(({ key }) => !dismissed.has(key));
  const spinOffs = (aiState?.stale ? undefined : aiState?.franchiseSpinOffs)
    ?.map((lead) => ({
      lead,
      key: `spin-off:${lead.type}:${franchiseNameKey(lead.title)}`,
    }))
    .filter(({ key }) => !dismissed.has(key));
  const resultCount = (suggestions?.length ?? 0) + (spinOffs?.length ?? 0);
  const hasResults = !!(
    franchiseLeads?.length || aiState?.franchiseSpinOffs?.length
  );
  return (
    <div className="space-y-4 text-xs">
      <section
        aria-label="Selected franchises"
        className="rounded-md border border-border-subtle bg-surface-1 px-3 py-2.5 sm:px-4"
      >
        <h4 className="text-sm font-medium">Selected franchises</h4>
        {!selected.length &&
          !canonical.length &&
          !manual.length &&
          !edits.externalFranchises?.length && (
            <p className="mt-1 text-foreground-muted">
              None selected. Add a match below, or continue without one.
            </p>
          )}
        <div className="divide-y divide-border-subtle">
          {selected.map((franchise) => {
            const key = providerIdentityKey(franchise.identity);
            return (
              <div key={key} className="space-y-2 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {franchise.name || "Unnamed franchise"}
                  </span>
                  <div className="flex items-center gap-1">
                    <div className="w-36">
                      <SelectField
                        label={`Franchise type for ${franchise.name}`}
                        hideLabel
                        value={franchise.type ?? "FRANCHISE"}
                        options={franchiseTypeSchema.options}
                        onChange={(type) =>
                          updateProviderSelections(
                            selected.map((row) =>
                              row === franchise ? { ...row, type } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    {draftId && (
                      <Button
                        type="button"
                        variant="ghost"
                        aria-expanded={expanded === key}
                        onClick={() => expand(expanded === key ? null : key)}
                      >
                        Related titles
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      aria-expanded={editing === key}
                      onClick={() => setEditing(editing === key ? null : key)}
                    >
                      {editing === key ? "Done" : "Edit name"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        updateProviderSelections(
                          selected.filter(
                            (row) => providerIdentityKey(row.identity) !== key,
                          ),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                {editing === key && (
                  <div className="max-w-sm">
                    <TextField
                      label="Franchise name"
                      value={franchise.name}
                      onChange={(name) =>
                        updateProviderSelections(
                          selected.map((row) =>
                            row === franchise ? { ...row, name } : row,
                          ),
                        )
                      }
                    />
                  </div>
                )}
                {draftId && expanded === key && (
                  <Members key={key} id={draftId} group={key} />
                )}
              </div>
            );
          })}
          {external.map((row) => (
            <div
              key={providerIdentityKey(row.identity)}
              className="flex flex-wrap items-center gap-2 py-1.5"
            >
              <span className="min-w-0 flex-1 font-medium">{row.name}</span>
              <div className="w-36">
                <SelectField
                  label={`Franchise type for ${row.name}`}
                  hideLabel
                  value={row.type ?? "FRANCHISE"}
                  options={franchiseTypeSchema.options}
                  onChange={(type) =>
                    onChange({
                      ...edits,
                      externalFranchises: external.map((item) =>
                        item === row ? { ...item, type } : item,
                      ),
                    })
                  }
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    externalFranchises:
                      edits.externalFranchises?.filter(
                        (item) =>
                          providerIdentityKey(item.identity) !==
                          providerIdentityKey(row.identity),
                      ) ?? [],
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {canonical.map((row) => (
            <div
              key={row.id}
              className="flex items-center justify-between gap-2 py-1.5"
            >
              <div>
                <p className="font-medium">{row.name}</p>
                <p className="text-foreground-muted">
                  TownHawll franchise · Type set by catalogue record
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    catalogueFranchises: canonical.filter(
                      (item) => item.id !== row.id,
                    ),
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          {manual.map((row) => (
            <div
              key={franchiseNameKey(row.name)}
              className="flex flex-wrap items-center gap-2 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{row.name}</p>
                <p className="text-foreground-muted">New TownHawll franchise</p>
              </div>
              <div className="w-36">
                <SelectField
                  label={`Franchise type for ${row.name}`}
                  hideLabel
                  value={row.type}
                  options={franchiseTypeSchema.options}
                  onChange={(type) =>
                    onChange({
                      ...edits,
                      manualFranchises: manual.map((item) =>
                        item === row ? { ...item, type } : item,
                      ),
                    })
                  }
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({
                    ...edits,
                    manualFranchises: manual.filter((item) => item !== row),
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      </section>
      <section aria-label="Find a franchise" className="space-y-3">
        <h4 className="text-sm font-medium">Find a franchise</h4>
        {!!availableGroups.length && (
          <div className="divide-y divide-border-subtle rounded-md border border-border-subtle px-3">
            {new Set(
              availableGroups.map((row) => row.name.trim().toLowerCase()),
            ).size < availableGroups.length && (
              <p>
                Several provider groups share a name. Compare their related
                titles before selecting a group.
              </p>
            )}
            {availableGroups.map((group) => {
              const key = providerIdentityKey(group.identity);
              const groupKey = franchiseNameKey(group.name);
              const alreadySelected =
                selected.some(
                  (item) =>
                    providerIdentityKey(item.identity) === key ||
                    franchiseNameKey(item.name) === groupKey,
                ) ||
                canonical.some(
                  ({ name }) => franchiseNameKey(name) === groupKey,
                ) ||
                manual.some(({ name }) => franchiseNameKey(name) === groupKey);
              return (
                <div key={key} className="space-y-2 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{group.name}</p>
                      <p className="text-foreground-muted">
                        {group.identity.provider}{" "}
                        {group.identity.entity === "collection"
                          ? "collection"
                          : "franchise"}{" "}
                        · Provider-confirmed
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={alreadySelected}
                      onClick={() =>
                        updateProviderSelections([...selected, group])
                      }
                    >
                      {alreadySelected ? "Added" : "Add"}
                    </Button>
                    {draftId && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-expanded={expanded === key}
                        onClick={() => expand(expanded === key ? null : key)}
                      >
                        Related titles
                      </Button>
                    )}
                  </div>
                  {draftId && expanded === key && (
                    <Members key={key} id={draftId} group={key} />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {namedContinuities.map(({ name, keyword }) => (
          <div
            key={providerIdentityKey(keyword.identity)}
            className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">{name}</p>
              <p className="text-foreground-muted">
                Possible shared universe · TMDB keyword
              </p>
            </div>
            {draftId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => lookUpFranchise(name)}
              >
                Search for franchise
              </Button>
            )}
          </div>
        ))}
        {gameAdaptation &&
          draftId &&
          (!Array.isArray(adaptation) ||
            !adaptation.length ||
            !!availableAdaptations.length) && (
            <div className="space-y-2">
              {adaptation === undefined && (
                <p role="status">Checking for a matching IGDB property…</p>
              )}
              {adaptation === "failed" && <p>IGDB lookup unavailable.</p>}
              {Array.isArray(adaptation) && adaptation.length === 0 && (
                <p>No exact IGDB property match.</p>
              )}
              {availableAdaptations.map(({ group }) => {
                const key = providerIdentityKey(group.identity);
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{group.name}</p>
                      <p className="text-foreground-muted">
                        Possible game adaptation · IGDB franchise match
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        onChange({
                          ...edits,
                          externalFranchises: [
                            ...(edits.externalFranchises ?? []),
                            group,
                          ],
                        })
                      }
                    >
                      Add
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        {draftId && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                ref={searchInput}
                aria-label="Search TownHawll and providers"
                placeholder="Search TownHawll and providers"
                className="min-w-0 flex-1"

                maxLength={100}
                value={query}
                onChange={(event) => {
                  sequence.current++;
                  setBusy(false);
                  setFailed(false);
                  setResults(undefined);
                  setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void search(query);
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy || query.trim().length < 2}
                onClick={() => void search(query)}
              >
                {busy ? "Searching…" : "Search"}
              </Button>
            </div>
            {failed && <p role="alert">Search failed. Try again.</p>}
            {results &&
              results.catalogue.length === 0 &&
              results.provider?.length === 0 && <p>No matching franchises.</p>}
            {results?.provider === null && <p>Provider search unavailable.</p>}
            {results?.provider?.map((row) => {
              const key = providerIdentityKey(row.identity);
              const existing = groups.some(
                (group) => providerIdentityKey(group.identity) === key,
              );
              const added = existing
                ? selected.some(
                    (group) => providerIdentityKey(group.identity) === key,
                  )
                : edits.externalFranchises?.some(
                    (group) => providerIdentityKey(group.identity) === key,
                  );
              return (
                <div key={key} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    {row.name}{" "}
                    <span className="text-foreground-muted">
                      · {row.identity.provider}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={added}
                    onClick={() => {
                      const group = groups.find(
                        (item) => providerIdentityKey(item.identity) === key,
                      );
                      if (group)
                        onChange({
                          ...edits,
                          changes: {
                            ...edits.changes,
                            franchises: editorialField(
                              [...selected, group],
                              document.source.title.mappings[0]!,
                            ),
                          },
                        });
                      else
                        onChange({
                          ...edits,
                          externalFranchises: [
                            ...(edits.externalFranchises ?? []),
                            row,
                          ],
                        });
                    }}
                  >
                    {added ? "Added" : "Select group"}
                  </Button>
                </div>
              );
            })}
            {results?.catalogue.map((row) => (
              <div key={row.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  {row.name}{" "}
                  <span className="text-foreground-muted">· TownHawll</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={canonical.some((item) => item.id === row.id)}
                  onClick={() =>
                    onChange({
                      ...edits,
                      catalogueFranchises: [
                        ...canonical,
                        { id: row.id, name: row.name },
                      ],
                    })
                  }
                >
                  Add
                </Button>
              </div>
            ))}
            {canAddManual && (
              <ManualFranchiseChoice
                key={searchedName}
                name={searchedName}
                onAdd={(type) =>
                  onChange({
                    ...edits,
                    manualFranchises: [...manual, { name: searchedName, type }],
                  })
                }
              />
            )}
          </div>
        )}
      </section>
      {franchiseAi && (
        <section
          aria-label="AI suggestions"
          className="space-y-2 border-t border-border-subtle pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-medium">AI suggestions</h4>
              <p className="mt-1 text-foreground-muted">
                Look for other franchises or spin-offs to review.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={
                franchiseAi.disabled ||
                franchiseAi.pending ||
                requesting ||
                running
              }
              onClick={() => void findMore()}
            >
              {running ? "Finding franchises…" : "Find more with AI"}
            </Button>
          </div>
          {(requesting || franchiseAi.pending || running) && (
            <p role="status">
              {aiState?.status === "RUNNING" && running
                ? "AI is checking franchise relationships…"
                : aiState?.status === "PENDING" && running
                  ? aiState.dispatchStatus === "PUBLISHED"
                    ? "Franchise search queued. Waiting for the Worker…"
                    : "Franchise search saved. Waiting for dispatch…"
                  : "Starting franchise search…"}
            </p>
          )}
          {(startError ||
            franchiseAi.error ||
            aiState?.status === "FAILED") && (
            <p role="alert">
              {franchiseAi.error ??
                (startError
                  ? "Could not start franchise discovery. Check the draft save message and try again."
                  : "Franchise discovery failed. Try again.")}
            </p>
          )}
          {franchiseAi.error && franchiseAi.retryStatus && (
            <Button size="sm" variant="ghost" onClick={franchiseAi.retryStatus}>
              Check AI status
            </Button>
          )}
          {aiState?.status === "CANCELLED" && (
            <p role="status">
              Franchise search cancelled. You can run it again.
            </p>
          )}
          {aiState?.stale && (
            <p>Draft changed. Run discovery again for current suggestions.</p>
          )}
          {aiState?.status === "COMPLETED" &&
            !aiState.stale &&
            !requesting &&
            !franchiseAi.pending && (
              <p role="status">
                {!suggestions
                  ? "AI finished, but its suggestions could not be loaded. Try running discovery again."
                  : resultCount
                    ? `AI search completed. ${resultCount} ${resultCount === 1 ? "suggestion" : "suggestions"} to review.`
                    : hasResults
                      ? "All suggestions from this search are dismissed."
                      : "AI found no additional relationship to suggest."}
              </p>
            )}
          {!!dismissed.size && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                onChange({ ...edits, dismissedFranchiseLeads: [] })
              }
            >
              Restore dismissed suggestions ({dismissed.size})
            </Button>
          )}
          {suggestions?.map(({ name, scope, rationale, key }) => (
            <div key={key} className="space-y-1">
              <p>
                <strong>{name}</strong> ·{" "}
                {scope === "PROPERTY"
                  ? "Property"
                  : scope === "SUBSERIES"
                    ? "Subseries"
                    : "Shared continuity"}{" "}
                · AI suggestion
              </p>
              <p className="text-foreground-muted">{rationale}</p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => lookUpFranchise(name)}
              >
                Look up
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Dismiss ${name}`}
                onClick={() => dismiss(key)}
              >
                Dismiss
              </Button>
            </div>
          ))}
          {!!spinOffs?.length && draftId && (
            <section className="space-y-2" aria-label="Possible spin-offs">
              <h4 className="font-medium">Possible spin-offs</h4>
              <ul className="space-y-2">
                {spinOffs.map(({ lead, key }) => (
                  <SpinOffLead
                    key={`${aiState?.operationId}:${key}`}
                    draftId={draftId}
                    lead={lead}
                    onDismiss={() => dismiss(key)}
                  />
                ))}
              </ul>
            </section>
          )}
        </section>
      )}
    </div>
  );
}

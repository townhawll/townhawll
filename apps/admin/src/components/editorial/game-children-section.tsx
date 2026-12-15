"use client";

import type {
  DraftGameChild,
  GameChildDestination,
  GameChildInput,
  RelatedGameCandidate,
} from "@townhawll/content/game-child-contracts";
import type { RelatedGameDiscoveryResult } from "@townhawll/content/game-child-admin";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { Button, Select, Spinner } from "@townhawll/ui";
import {
  AlertCircle,
  ChevronDown,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  GameChildFields,
  gameChildForm,
  parseGameChildForm,
  type DraftMembership,
  type GameChildForm,
} from "../game-content/game-child-fields";
import {
  gameChildrenEndpoint,
  gameChildHref,
  gameContentRequest,
} from "../game-content/game-content-client";
import { readable } from "../catalogue/catalogue-fields";

type Match = RelatedGameDiscoveryResult["matches"][number];
type Independent = RelatedGameDiscoveryResult["independent"][number];
export type DraftGameChildrenData = {
  candidates: RelatedGameCandidate[];
  matches: Match[];
  eligibleExpansions: { id: string; name: string }[];
  independent?: Independent[];
  truncated?: boolean;
  reverseUnavailable?: boolean;
  unavailableIds?: string[];
  steamUnavailable?: string[];
  steamDeferred?: string[];
};

const groups: {
  destination: GameChildDestination;
  label: string;
  empty: string;
}[] = [
  {
    destination: "GAME_VERSION",
    label: "Versions",
    empty: "No version candidates.",
  },
  {
    destination: "GAME_EDITION",
    label: "Editions",
    empty: "No edition candidates.",
  },
  {
    destination: "GAME_ADD_ON",
    label: "Add-ons",
    empty: "No add-on candidates.",
  },
];

const destinationLabels: Record<GameChildDestination, string> = {
  GAME_VERSION: "Version",
  GAME_EDITION: "Edition",
  GAME_ADD_ON: "Add-on",
};

function releaseLabel(value: GameChildInput["release"]) {
  if (!value) return "Not provided";
  if (value.precision === "DAY") return value.date;
  if (value.precision === "MONTH")
    return `${value.year}-${String(value.month).padStart(2, "0")}`;
  if (value.precision === "QUARTER") return `${value.year} Q${value.quarter}`;
  return String(value.year);
}

function matchHref(match: Match) {
  if (match.destination === "TITLE")
    return `/content/catalogue/${encodeURIComponent(match.id)}`;
  if (
    match.parentTitleId &&
    (match.destination === "GAME_VERSION" ||
      match.destination === "GAME_EDITION" ||
      match.destination === "GAME_ADD_ON")
  )
    return gameChildHref(match.parentTitleId, {
      destination: match.destination,
      id: match.id,
    });
  return undefined;
}

function makeChild(destination: GameChildDestination): DraftGameChild {
  const localId = crypto.randomUUID();
  const content: GameChildInput =
    destination === "GAME_VERSION"
      ? {
          destination,
          name: "",
          kind: "TECHNICAL",
          platforms: [],
          requirements: [],
        }
      : destination === "GAME_EDITION"
        ? { destination, name: "", platformIds: [], expansionIds: [] }
        : { destination, name: "", kind: "DLC" };
  return { localId, content, addOnLocalIds: [] };
}

function membershipIds(child: DraftGameChild) {
  return child.content.destination === "GAME_EDITION"
    ? [
        ...(child.versionLocalId ? [child.versionLocalId] : []),
        ...child.addOnLocalIds,
      ]
    : [];
}

export function GameChildrenSection({
  selected,
  data,
  loading,
  refreshing,
  error,
  canOverride,
  disabled,
  onRefresh,
  onChange,
  onLocalDirtyChange,
  onNavigateToRelationships,
}: {
  selected: DraftGameChild[];
  data?: DraftGameChildrenData | undefined;
  loading: boolean;
  refreshing: boolean;
  error?: string | undefined;
  canOverride: boolean;
  disabled: boolean;
  onRefresh: () => void;
  onChange: (children: DraftGameChild[]) => void;
  onLocalDirtyChange: (dirty: boolean) => void;
  onNavigateToRelationships: () => void;
}) {
  const [forms, setForms] = useState<Record<string, GameChildForm>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [blockedRemoval, setBlockedRemoval] = useState<string>();
  const [platformNames, setPlatformNames] = useState<Record<string, string>>(
    {},
  );
  const [platformLookupError, setPlatformLookupError] = useState(false);

  const versionIds = useMemo(
    () =>
      new Set(
        selected
          .filter((child) => child.content.destination === "GAME_VERSION")
          .map((child) => child.localId),
      ),
    [selected],
  );
  const addOnIds = useMemo(
    () =>
      new Set(
        selected
          .filter((child) => child.content.destination === "GAME_ADD_ON")
          .map((child) => child.localId),
      ),
    [selected],
  );
  const candidateIds = useMemo(
    () => new Set((data?.candidates ?? []).map((candidate) => candidate.id)),
    [data?.candidates],
  );
  const localDirty = Object.keys(formErrors).length > 0;
  useEffect(
    () => onLocalDirtyChange(localDirty),
    [localDirty, onLocalDirtyChange],
  );

  const platformIds = useMemo(
    () =>
      [
        ...new Set([
          ...selected.flatMap(({ content }) =>
            content.destination === "GAME_VERSION"
              ? (content.platforms ?? []).map(({ platformId }) => platformId)
              : content.destination === "GAME_EDITION"
                ? (content.platformIds ?? [])
                : [],
          ),
          ...(data?.candidates ?? []).flatMap(({ proposed }) =>
            proposed.destination === "GAME_VERSION"
              ? (proposed.platforms ?? []).map(({ platformId }) => platformId)
              : proposed.destination === "GAME_EDITION"
                ? (proposed.platformIds ?? [])
                : [],
          ),
        ]),
      ].filter(Boolean),
    [data?.candidates, selected],
  );
  const platformKey = platformIds.join(",");
  useEffect(() => {
    if (!platformKey) return;
    const abort = new AbortController();
    gameContentRequest<{ id: string; name: string }[]>(
      gameChildrenEndpoint,
      {
        action: "lookup",
        input: { kind: "platform", ids: platformKey.split(",") },
      },
      abort.signal,
    )
      .then((rows) => {
        if (!abort.signal.aborted)
          setPlatformNames((current) => ({
            ...current,
            ...Object.fromEntries(rows.map(({ id, name }) => [id, name])),
          }));
        setPlatformLookupError(false);
      })
      .catch(() => {
        if (!abort.signal.aborted) setPlatformLookupError(true);
      });
    return () => abort.abort();
  }, [platformKey]);

  function candidateMatches(candidate: RelatedGameCandidate) {
    const keys = new Set(
      candidate.claims.map(({ identity }) => providerIdentityKey(identity)),
    );
    return (data?.matches ?? []).filter(({ key }) => keys.has(key));
  }

  function childFor(candidateId: string) {
    return selected.find((child) => child.candidateId === candidateId);
  }

  function updateChild(localId: string, update: Partial<DraftGameChild>) {
    onChange(
      selected.map((child) =>
        child.localId === localId ? { ...child, ...update } : child,
      ),
    );
  }

  function removeChild(child: DraftGameChild) {
    const dependents = selected.filter(
      (candidate) =>
        candidate.localId !== child.localId &&
        candidate.content.destination === "GAME_EDITION" &&
        membershipIds(candidate).includes(child.localId),
    );
    if (dependents.length) {
      setBlockedRemoval(
        `${child.content.name || "This item"} is included in ${dependents
          .map(({ content }) => content.name || "an unnamed edition")
          .join(", ")}. Remove it from each edition before deselecting it.`,
      );
      setExpanded((current) => new Set(current).add(dependents[0]!.localId));
      return;
    }
    setBlockedRemoval(undefined);
    onChange(
      selected.filter((candidate) => candidate.localId !== child.localId),
    );
    setForms((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
    setFormErrors((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
  }

  function updateForm(child: DraftGameChild, form: GameChildForm) {
    setForms((current) => ({ ...current, [child.localId]: form }));
    const parsed = parseGameChildForm(form);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setFormErrors((current) => ({
        ...current,
        [child.localId]: `${issue?.path.join(" → ") || "Content"}: ${issue?.message ?? "Check this value."}`,
      }));
      return;
    }
    setFormErrors((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
    let content = parsed.data;
    if (content.destination === "GAME_EDITION") {
      const {
        versionId: _versionId,
        addOnIds: _addOnIds,
        ...draftContent
      } = content;
      content = draftContent;
    }
    updateChild(child.localId, { content });
  }

  function changeClassification(
    child: DraftGameChild,
    destination: GameChildDestination,
  ) {
    const candidate = data?.candidates.find(
      (item) => item.id === child.candidateId,
    );
    if (!candidate || !candidate.destinations.includes(destination)) return;
    const form = gameChildForm(destination, child.content);
    const parsed = parseGameChildForm(form);
    if (!parsed.success) return;
    let content = parsed.data;
    if (content.destination === "GAME_EDITION") {
      const {
        versionId: _versionId,
        addOnIds: _addOnIds,
        ...draftContent
      } = content;
      content = draftContent;
    }
    setForms((current) => ({ ...current, [child.localId]: form }));
    setFormErrors((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
    updateChild(child.localId, {
      content,
      ...(destination !== "GAME_EDITION" && {
        versionLocalId: undefined,
        addOnLocalIds: [],
      }),
    });
  }

  function selectCandidate(candidate: RelatedGameCandidate) {
    const existing = childFor(candidate.id);
    if (existing) {
      removeChild(existing);
      return;
    }
    if (candidateMatches(candidate).length) return;
    if (candidate.requiresClassification && !canOverride) return;
    onChange([
      ...selected,
      {
        localId: crypto.randomUUID(),
        candidateId: candidate.id,
        content: candidate.proposed,
        addOnLocalIds: [],
      },
    ]);
    setBlockedRemoval(undefined);
  }

  function membershipFor(child: DraftGameChild): DraftMembership {
    const editions = data?.eligibleExpansions ?? [];
    return {
      versions: selected
        .filter(
          (item) =>
            item.content.destination === "GAME_VERSION" &&
            item.localId !== child.localId,
        )
        .map(({ localId, content }) => ({ id: localId, name: content.name })),
      addOns: selected
        .filter(
          (item) =>
            item.content.destination === "GAME_ADD_ON" &&
            item.localId !== child.localId,
        )
        .map(({ localId, content }) => ({ id: localId, name: content.name })),
      expansions: editions,
      ...(child.versionLocalId && { versionLocalId: child.versionLocalId }),
      addOnLocalIds: child.addOnLocalIds,
      expansionIds:
        child.content.destination === "GAME_EDITION"
          ? (child.content.expansionIds ?? [])
          : [],
      onVersionChange: (versionLocalId) =>
        updateChild(child.localId, { versionLocalId }),
      onAddOnsChange: (addOnLocalIds) =>
        updateChild(child.localId, { addOnLocalIds }),
      onExpansionsChange: (expansionIds) => {
        if (child.content.destination !== "GAME_EDITION") return;
        updateChild(child.localId, {
          content: { ...child.content, expansionIds },
        });
      },
    };
  }

  function matchesForIndependent(item: Independent) {
    const key = providerIdentityKey(item.identity);
    return (data?.matches ?? []).filter((match) => match.key === key);
  }

  const errorPaths = selected.flatMap((child) => {
    const errors = [
      ...(formErrors[child.localId] ? [formErrors[child.localId]!] : []),
      ...(child.versionLocalId && !versionIds.has(child.versionLocalId)
        ? ["Choose an available version or remove this edition reference."]
        : []),
      ...child.addOnLocalIds
        .filter((id) => !addOnIds.has(id))
        .map(
          () => "Choose an available add-on or remove this edition reference.",
        ),
      ...(child.content.destination === "GAME_EDITION" &&
      (child.content.expansionIds ?? []).some(
        (id) => !data?.eligibleExpansions.some((item) => item.id === id),
      )
        ? ["Choose an eligible expansion or remove this edition reference."]
        : []),
    ];
    return errors.map(
      (message) => `${child.content.name || "This item"}: ${message}`,
    );
  });

  return (
    <section className="space-y-5" aria-labelledby="game-children-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="game-children-heading" className="text-lg font-semibold">
            Versions &amp; Additional Content
          </h2>
          <p className="mt-1 max-w-3xl text-sm leading-5 text-foreground-secondary">
            Select only the related content you want created with this game.
            Review every suggested value before submission.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled || refreshing}
          onClick={onRefresh}
        >
          {refreshing ? (
            <Spinner className="size-3.5" />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden="true" />
          )}
          {refreshing ? "Refreshing…" : "Refresh provider results"}
        </Button>
      </header>

      {loading && (
        <p
          role="status"
          className="inline-flex items-center gap-2 text-sm text-foreground-secondary"
        >
          <Spinner className="size-4" /> Discovering related game content…
        </p>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || refreshing}
            onClick={onRefresh}
          >
            Try again
          </Button>
        </div>
      )}

      {platformLookupError && platformIds.length > 0 && (
        <p className="text-xs text-warning" role="status">
          Some platform names could not be resolved; provider identifiers remain
          unchanged.
        </p>
      )}

      {groups.map(({ destination, label, empty }) => {
        const items = (data?.candidates ?? []).filter((candidate) => {
          const selectedChild = childFor(candidate.id);
          return (
            (selectedChild?.content.destination ??
              candidate.proposed.destination) === destination
          );
        });
        const manual = selected.filter(
          (child) =>
            child.content.destination === destination &&
            (!child.candidateId || !candidateIds.has(child.candidateId)),
        );
        const count = selected.filter(
          (child) => child.content.destination === destination,
        ).length;
        return (
          <section key={destination} className="space-y-2" aria-label={label}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-auto text-sm font-semibold">
                {label}{" "}
                <span className="font-normal text-foreground-muted">
                  ({count} selected)
                </span>
              </h3>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => onChange([...selected, makeChild(destination)])}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Add {destinationLabels[destination].toLowerCase()}
              </Button>
            </div>
            {!items.length && !manual.length && (
              <p className="text-sm text-foreground-muted">{empty}</p>
            )}
            <ul className="divide-y divide-border-subtle">
              {items.map((candidate) => {
                const child = childFor(candidate.id);
                const matches = candidateMatches(candidate);
                const conflict = selected.some(
                  (other) =>
                    other.localId !== child?.localId &&
                    Boolean(
                      other.candidateId &&
                      data?.candidates
                        .find((item) => item.id === other.candidateId)
                        ?.claims.some(({ identity }) =>
                          candidate.claims.some(
                            (claim) =>
                              providerIdentityKey(claim.identity) ===
                              providerIdentityKey(identity),
                          ),
                        ),
                    ),
                );
                const isOpen = expanded.has(candidate.id) || Boolean(child);
                const form = child
                  ? (forms[child.localId] ??
                    gameChildForm(child.content.destination, child.content))
                  : undefined;
                const selectedDestination = child?.content.destination;
                const canSelect =
                  !disabled &&
                  (Boolean(child) ||
                    (!matches.length &&
                      !conflict &&
                      (!candidate.requiresClassification || canOverride)));
                return (
                  <li key={candidate.id} className="py-3">
                    <div className="flex flex-wrap items-start gap-3">
                      <label className="flex min-w-0 flex-1 items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 accent-accent"
                          checked={Boolean(child)}
                          disabled={!canSelect}
                          onChange={() => selectCandidate(candidate)}
                          aria-label={`Select ${candidate.proposed.name}`}
                        />
                        <span className="min-w-0">
                          <span className="block break-words text-sm font-medium">
                            {candidate.proposed.name}
                          </span>
                          <span className="mt-0.5 block text-xs text-foreground-secondary">
                            {candidate.providerCategory ??
                              readable(candidate.proposed.destination)}
                            {" · "}
                            {releaseLabel(candidate.proposed.release)}
                          </span>
                        </span>
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(candidate.id))
                              next.delete(candidate.id);
                            else next.add(candidate.id);
                            return next;
                          })
                        }
                      >
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                        {isOpen ? "Close details" : "Review details"}
                      </Button>
                    </div>
                    {matches.length > 0 && (
                      <ul className="ml-7 mt-2 space-y-1 text-xs text-warning">
                        {matches.map((match) => {
                          const href = matchHref(match);
                          return (
                            <li key={match.key}>
                              {match.deleted
                                ? "This provider identity belongs to a deleted record."
                                : `Already imported as ${readable(match.destination)}: ${match.name}.`}
                              {href && (
                                <>
                                  {" "}
                                  <Link className="underline" href={href}>
                                    View record
                                  </Link>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {conflict && (
                      <p className="ml-7 mt-2 text-xs text-danger" role="alert">
                        This provider identity overlaps another selected item.
                        Resolve the selection before submission.
                      </p>
                    )}
                    {candidate.requiresClassification && !canOverride && (
                      <p className="ml-7 mt-2 text-xs text-warning">
                        This classification needs the content override
                        permission.
                      </p>
                    )}
                    {isOpen && (
                      <div className="ml-7 mt-3 space-y-3">
                        <dl className="grid gap-2 text-xs sm:grid-cols-3">
                          <div>
                            <dt className="text-foreground-muted">
                              Description
                            </dt>
                            <dd className="mt-0.5 text-foreground-secondary">
                              {candidate.proposed.description || "Not provided"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-foreground-muted">Platforms</dt>
                            <dd className="mt-0.5 text-foreground-secondary">
                              {candidate.proposed.destination === "GAME_VERSION"
                                ? candidate.proposed.platforms?.length
                                  ? candidate.proposed.platforms
                                      .map(
                                        ({ platformId }) =>
                                          platformNames[platformId] ??
                                          platformId,
                                      )
                                      .join(", ")
                                  : "Not provided"
                                : candidate.proposed.destination ===
                                    "GAME_EDITION"
                                  ? candidate.proposed.platformIds?.length
                                    ? candidate.proposed.platformIds
                                        .map(
                                          (platformId) =>
                                            platformNames[platformId] ??
                                            platformId,
                                        )
                                        .join(", ")
                                    : "Not provided"
                                  : "Not applicable"}
                            </dd>
                          </div>
                          {candidate.proposed.destination === "GAME_VERSION" &&
                            (candidate.proposed.requirements?.length ?? 0) >
                              0 && (
                              <div>
                                <dt className="text-foreground-muted">
                                  System requirements
                                </dt>
                                <dd className="mt-0.5 text-foreground-secondary">
                                  {candidate.proposed
                                    .requirements!.map(
                                      (req) =>
                                        `${readable(req.platform)} (${readable(req.tier)})`,
                                    )
                                    .join(", ")}
                                </dd>
                              </div>
                            )}
                          <div>
                            <dt className="text-foreground-muted">Evidence</dt>
                            <dd className="mt-0.5 text-foreground-secondary">
                              {candidate.evidence.length
                                ? candidate.evidence.join(" · ")
                                : "Provider relationship"}
                            </dd>
                          </div>
                        </dl>
                        {child && (
                          <div className="space-y-3">
                            {candidate.requiresClassification && (
                              <label className="grid max-w-md gap-1.5 text-xs text-foreground-secondary">
                                Classification
                                <Select
                                  value={
                                    selectedDestination ??
                                    candidate.proposed.destination
                                  }
                                  disabled={disabled}
                                  options={candidate.destinations.map(
                                    (value) => ({
                                      value,
                                      label: destinationLabels[value],
                                    }),
                                  )}
                                  onValueChange={(value) =>
                                    changeClassification(child, value)
                                  }
                                />
                              </label>
                            )}
                            {selectedDestination && (
                              <GameChildFields
                                form={form!}
                                parentTitleId={null}
                                draftMode
                                draftMembership={
                                  selectedDestination === "GAME_EDITION"
                                    ? membershipFor(child)
                                    : undefined
                                }
                                platformNames={platformNames}
                                disabled={disabled}
                                onChange={(next) => updateForm(child, next)}
                              />
                            )}
                            {formErrors[child.localId] && (
                              <p className="text-xs text-danger" role="alert">
                                {formErrors[child.localId]}
                              </p>
                            )}
                          </div>
                        )}
                        {!child && (
                          <p className="text-xs text-foreground-muted">
                            Provider details are suggestions. Select this item
                            to edit its metadata before it is included.
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
              {manual.map((child) => {
                const isOpen = expanded.has(child.localId);
                const form =
                  forms[child.localId] ??
                  gameChildForm(child.content.destination, child.content);
                return (
                  <li key={child.localId} className="py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-medium">
                          {child.content.name ||
                            `New ${destinationLabels[destination].toLowerCase()}`}
                        </p>
                        <p className="text-xs text-foreground-secondary">
                          {child.content.destination === "GAME_VERSION" ||
                          child.content.destination === "GAME_ADD_ON"
                            ? readable(child.content.kind)
                            : "Entered by administrator"}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(child.localId))
                              next.delete(child.localId);
                            else next.add(child.localId);
                            return next;
                          })
                        }
                      >
                        {isOpen ? "Close editor" : "Edit"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={`Remove ${child.content.name || "new entry"}`}
                        onClick={() => removeChild(child)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Remove
                      </Button>
                    </div>
                    {isOpen && (
                      <div className="mt-3 space-y-3">
                        <GameChildFields
                          form={form}
                          parentTitleId={null}
                          draftMode
                          draftMembership={
                            destination === "GAME_EDITION"
                              ? membershipFor(child)
                              : undefined
                          }
                          platformNames={platformNames}
                          disabled={disabled}
                          onChange={(next) => updateForm(child, next)}
                        />
                        {formErrors[child.localId] && (
                          <p className="text-xs text-danger" role="alert">
                            {formErrors[child.localId]}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {blockedRemoval && (
        <p className="text-sm text-warning" role="alert">
          {blockedRemoval}
        </p>
      )}
      {errorPaths.length > 0 && (
        <div className="space-y-1 text-xs text-danger" role="status">
          {errorPaths.map((message, index) => (
            <p key={`${index}:${message}`}>
              <AlertCircle
                className="mr-1 inline size-3.5"
                aria-hidden="true"
              />
              {message}
            </p>
          ))}
        </div>
      )}

      <section
        className="space-y-2 border-t border-border-subtle pt-4"
        aria-label="Related independent titles"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-sm font-semibold">
            Related independent titles
          </h3>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={onNavigateToRelationships}
          >
            Review title relationships
          </Button>
        </div>
        {data?.independent?.length ? (
          <ul className="divide-y divide-border-subtle">
            {data.independent.map((item) => {
              const matches = matchesForIndependent(item);
              const match = matches[0];
              const href = match ? matchHref(match) : undefined;
              return (
                <li
                  key={providerIdentityKey(item.identity)}
                  className="flex flex-wrap items-start gap-2 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">
                      {item.name}
                    </p>
                    <p className="text-xs text-foreground-secondary">
                      {item.providerCategory} · {releaseLabel(item.release)}
                    </p>
                    {match ? (
                      <p className="mt-1 text-xs text-warning">
                        Already linked to {readable(match.destination)}{" "}
                        {match.name}.{" "}
                        {href && (
                          <Link className="underline" href={href}>
                            View record
                          </Link>
                        )}
                      </p>
                    ) : (
                      <Link
                        className="mt-1 inline-block text-xs text-accent-hover underline"
                        href={`/content/new?type=GAME&id=${encodeURIComponent(item.identity.id)}`}
                      >
                        Start a separate game import
                      </Link>
                    )}
                  </div>
                  {item.description && (
                    <p className="w-full text-xs leading-5 text-foreground-muted">
                      {item.description}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-foreground-muted">
            {loading
              ? "Related independent titles will appear after discovery."
              : "No related independent titles were found."}
          </p>
        )}
      </section>

      {data && (
        <div className="space-y-1 text-xs text-foreground-muted">
          {data.truncated && (
            <p>Some related results were omitted. Refresh to check again.</p>
          )}
          {data.reverseUnavailable && (
            <p>
              Reverse provider relationships were unavailable; results may be
              incomplete.
            </p>
          )}
          {data.unavailableIds?.length ? (
            <p>
              {data.unavailableIds.length} provider records could not be loaded.
            </p>
          ) : null}
          {data.steamUnavailable?.length ? (
            <p>
              Steam metadata could not be loaded for{" "}
              {data.steamUnavailable.length} version candidates.
            </p>
          ) : null}
          {data.steamDeferred?.length ? (
            <p>
              Steam metadata lookup was deferred for {data.steamDeferred.length}{" "}
              additional versions.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}

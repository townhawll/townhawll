"use client";

import type {
  DraftGameChild,
  GameChildDestination,
  GameChildInput,
  RelatedGameCandidate,
  RelatedGameReview,
  RelatedGameReviewReason,
} from "@townhawll/content/game-child-contracts";
import type { RelatedGameDiscoveryResult } from "@townhawll/content/game-child-admin";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { Button, Select, Spinner, cn } from "@townhawll/ui";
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
type TabKey = GameChildDestination | "REVIEW";

export type DraftGameChildrenData = {
  candidates: RelatedGameCandidate[];
  reviewCandidates?: RelatedGameCandidate[];
  needsReview?: RelatedGameReview[];
  matches: Match[];
  eligibleExpansions: { id: string; name: string }[];
  truncated?: boolean;
  reverseUnavailable?: boolean;
  unavailableIds?: string[];
  steamUnavailable?: string[];
  steamDeferred?: string[];
};

const tabs: {
  key: TabKey;
  label: string;
  singular: string;
  empty: string;
}[] = [
  {
    key: "GAME_VERSION",
    label: "Versions",
    singular: "version",
    empty: "No version candidates found.",
  },
  {
    key: "GAME_EDITION",
    label: "Editions",
    singular: "edition",
    empty: "No edition candidates found.",
  },
  {
    key: "GAME_ADD_ON",
    label: "DLC",
    singular: "DLC",
    empty: "No DLC candidates found.",
  },
  {
    key: "REVIEW",
    label: "Needs review",
    singular: "item",
    empty: "No items require classification review.",
  },
];

const destinationLabels: Record<GameChildDestination, string> = {
  GAME_VERSION: "Version",
  GAME_EDITION: "Edition",
  GAME_ADD_ON: "DLC",
};

const reviewReasons: Record<RelatedGameReviewReason, string> = {
  PARENT_EVIDENCE_REQUIRED:
    "Provider did not confirm a direct parent relationship for this entry.",
  POSSIBLE_COMMERCIAL_PRODUCT:
    "Provider name or metadata suggests a commercial bundle or currency pack.",
  CONFLICTING_PARENT: "Provider links point to more than one parent game.",
  CONFLICTING_EVIDENCE: "Provider metadata and relationship links conflict.",
  EXPANSION_SCOPE:
    "Provider did not distinguish between a minor DLC and an independent expansion.",
  INSUFFICIENT_EVIDENCE:
    "Provider metadata is insufficient to classify automatically.",
};

function releaseLabel(value: GameChildInput["release"]) {
  if (!value) return null;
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

function platformIdsForContent(content: GameChildInput): string[] {
  if (content.destination === "GAME_VERSION")
    return (content.platforms ?? []).map(({ platformId }) => platformId);
  if (content.destination === "GAME_EDITION") return content.platformIds ?? [];
  return [];
}

export function GameChildrenSection({
  selected,
  data,
  loading,
  refreshing,
  error,
  canOverride,
  disabled,
  refreshDisabled = false,
  onRefresh,
  onChange,
  onLocalDirtyChange,
}: {
  selected: DraftGameChild[];
  data?: DraftGameChildrenData | undefined;
  loading: boolean;
  refreshing: boolean;
  error?: string | undefined;
  canOverride: boolean;
  disabled: boolean;
  refreshDisabled?: boolean;
  onRefresh: () => void;
  onChange: (children: DraftGameChild[]) => void;
  onLocalDirtyChange: (dirty: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>("GAME_VERSION");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, GameChildForm>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [blockedRemoval, setBlockedRemoval] = useState<string>();
  const [platformNames, setPlatformNames] = useState<Record<string, string>>(
    {},
  );
  const [platformLookupError, setPlatformLookupError] = useState(false);
  const [reviewTargets, setReviewTargets] = useState<
    Record<string, GameChildDestination>
  >({});
  const [resolvedReviewDestinations, setResolvedReviewDestinations] = useState<
    Record<string, GameChildDestination>
  >({});
  const [reviewError, setReviewError] = useState<string>();
  const [ignoredReviewKeys, setIgnoredReviewKeys] = useState<Set<string>>(
    () => new Set(),
  );

  function plural(count: number, singular: string, pluralWord: string) {
    return `${count} ${count === 1 ? singular : pluralWord}`;
  }

  const allCandidates = useMemo(
    () => [...(data?.candidates ?? []), ...(data?.reviewCandidates ?? [])],
    [data?.candidates, data?.reviewCandidates],
  );
  const selectedByCandidate = useMemo(
    () =>
      new Map(
        selected
          .filter((child) => child.candidateId)
          .map((child) => [child.candidateId!, child]),
      ),
    [selected],
  );
  const candidateIds = useMemo(
    () => new Set(allCandidates.map((candidate) => candidate.id)),
    [allCandidates],
  );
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

  const localDirty = Object.keys(formErrors).length > 0;
  useEffect(
    () => onLocalDirtyChange(localDirty),
    [localDirty, onLocalDirtyChange],
  );

  const platformIds = useMemo(
    () =>
      [
        ...new Set([
          ...selected.flatMap(({ content }) => platformIdsForContent(content)),
          ...allCandidates.flatMap(({ proposed }) =>
            platformIdsForContent(proposed),
          ),
        ]),
      ].filter(Boolean),
    [allCandidates, selected],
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
        if (!abort.signal.aborted) {
          setPlatformNames((current) => ({
            ...current,
            ...Object.fromEntries(rows.map(({ id, name }) => [id, name])),
          }));
          setPlatformLookupError(false);
        }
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

  function identityMatches(identity: RelatedGameReview["identity"]) {
    const key = providerIdentityKey(identity);
    return (data?.matches ?? []).filter((match) => match.key === key);
  }

  function childFor(candidateId: string) {
    return selectedByCandidate.get(candidateId);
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
      setActiveTab("GAME_EDITION");
      setExpandedId(dependents[0]!.candidateId ?? dependents[0]!.localId);
      return;
    }
    setBlockedRemoval(undefined);
    onChange(selected.filter((item) => item.localId !== child.localId));
    setForms((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
    setFormErrors((current) => {
      const { [child.localId]: _removed, ...remaining } = current;
      return remaining;
    });
    if (expandedId === child.localId || expandedId === child.candidateId)
      setExpandedId(null);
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

  function convertContent(
    proposed: GameChildInput,
    destination: GameChildDestination,
  ): GameChildInput | null {
    if (proposed.destination === destination) return proposed;
    const form = gameChildForm(destination, proposed);
    const parsed = parseGameChildForm(form);
    if (!parsed.success) return null;
    if (parsed.data.destination === "GAME_EDITION") {
      const {
        versionId: _versionId,
        addOnIds: _addOnIds,
        ...draftContent
      } = parsed.data;
      return draftContent;
    }
    return parsed.data;
  }

  function selectCandidate(candidate: RelatedGameCandidate) {
    const existing = childFor(candidate.id);
    if (existing) {
      removeChild(existing);
      return;
    }
    if (candidateMatches(candidate).length) return;
    if (candidate.requiresClassification && !canOverride) return;
    const resolvedDestination = resolvedReviewDestinations[candidate.id];
    const content = resolvedDestination
      ? (convertContent(candidate.proposed, resolvedDestination) ??
        candidate.proposed)
      : candidate.proposed;
    onChange([
      ...selected,
      {
        localId: crypto.randomUUID(),
        candidateId: candidate.id,
        content,
        ...(resolvedDestination && {
          classificationReason: `Editorial classified as ${destinationLabels[resolvedDestination]}`,
        }),
        addOnLocalIds: [],
      },
    ]);
    setBlockedRemoval(undefined);
  }

  function resolveReviewCandidate(
    item: RelatedGameReview,
    candidate: RelatedGameCandidate,
    destination: GameChildDestination,
  ) {
    setReviewError(undefined);
    if (!canOverride) {
      setReviewError("Catalogue override permission is required to resolve.");
      return;
    }
    const reason = `Editorial classified as ${destinationLabels[destination]}`;
    const content = convertContent(candidate.proposed, destination);
    if (!content) {
      setReviewError(
        `Could not prepare ${item.name} as ${destinationLabels[destination]}.`,
      );
      return;
    }
    const existing = childFor(candidate.id);
    if (existing) {
      updateChild(existing.localId, {
        content,
        classificationReason: reason,
        ...(destination !== "GAME_EDITION" && {
          versionLocalId: undefined,
          addOnLocalIds: [],
        }),
      });
    } else {
      onChange([
        ...selected,
        {
          localId: crypto.randomUUID(),
          candidateId: candidate.id,
          content,
          classificationReason: reason,
          addOnLocalIds: [],
        },
      ]);
    }
    setResolvedReviewDestinations((current) => ({
      ...current,
      [candidate.id]: destination,
    }));
    setActiveTab(destination);
    setExpandedId(candidate.id);
  }

  function membershipFor(child: DraftGameChild): DraftMembership {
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
      expansions: data?.eligibleExpansions ?? [],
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

  function formatPlatforms(content: GameChildInput): string | null {
    const ids = platformIdsForContent(content);
    if (!ids.length) return null;
    const names = ids.map((id) => platformNames[id]).filter(Boolean);
    return names.length ? names.join(", ") : `${ids.length} platform(s)`;
  }

  const pendingReviewItems = useMemo(
    () =>
      (data?.needsReview ?? []).filter(
        (item) =>
          (!item.candidateId ||
            (!selectedByCandidate.has(item.candidateId) &&
              !resolvedReviewDestinations[item.candidateId])) &&
          !ignoredReviewKeys.has(providerIdentityKey(item.identity)),
      ),
    [
      data?.needsReview,
      ignoredReviewKeys,
      resolvedReviewDestinations,
      selectedByCandidate,
    ],
  );

  function candidatesForTab(destination: GameChildDestination) {
    const base = data?.candidates ?? [];
    const resolvedFromReview = (data?.reviewCandidates ?? []).filter(
      (item) =>
        selectedByCandidate.has(item.id) ||
        resolvedReviewDestinations[item.id] !== undefined,
    );
    return [...base, ...resolvedFromReview].filter((candidate) => {
      const selectedChild = childFor(candidate.id);
      const effectiveDestination =
        selectedChild?.content.destination ??
        resolvedReviewDestinations[candidate.id] ??
        candidate.proposed.destination;
      return effectiveDestination === destination;
    });
  }

  function manualForTab(destination: GameChildDestination) {
    return selected.filter(
      (child) =>
        child.content.destination === destination &&
        (!child.candidateId || !candidateIds.has(child.candidateId)),
    );
  }

  const countsByTab = {
    GAME_VERSION: {
      total:
        candidatesForTab("GAME_VERSION").length +
        manualForTab("GAME_VERSION").length,
      selected: selected.filter(
        ({ content }) => content.destination === "GAME_VERSION",
      ).length,
    },
    GAME_EDITION: {
      total:
        candidatesForTab("GAME_EDITION").length +
        manualForTab("GAME_EDITION").length,
      selected: selected.filter(
        ({ content }) => content.destination === "GAME_EDITION",
      ).length,
    },
    GAME_ADD_ON: {
      total:
        candidatesForTab("GAME_ADD_ON").length +
        manualForTab("GAME_ADD_ON").length,
      selected: selected.filter(
        ({ content }) => content.destination === "GAME_ADD_ON",
      ).length,
    },
    REVIEW: {
      total: pendingReviewItems.length,
      selected: 0,
    },
  };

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

  const activeTabMeta = tabs.find((tab) => tab.key === activeTab)!;

  return (
    <section className="space-y-4" aria-labelledby="game-children-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="game-children-heading" className="text-lg font-semibold">
            Versions, Editions &amp; DLC
          </h2>
          <p className="mt-1 text-sm text-foreground-secondary">
            Select or add versions, editions, and DLC to create when this game
            is submitted.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled || refreshDisabled || refreshing}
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

      <p
        className="rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-xs text-foreground-secondary"
        aria-live="polite"
      >
        Selected to create:{" "}
        <span className="font-medium text-foreground">
          {plural(countsByTab.GAME_VERSION.selected, "version", "versions")} ·{" "}
          {plural(countsByTab.GAME_EDITION.selected, "edition", "editions")} ·{" "}
          {countsByTab.GAME_ADD_ON.selected} DLC
        </span>
      </p>

      {loading && (
        <p
          role="status"
          className="inline-flex items-center gap-2 text-sm text-foreground-secondary"
        >
          <Spinner className="size-4" /> Loading related game content…
        </p>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || refreshDisabled || refreshing}
            onClick={onRefresh}
          >
            Try again
          </Button>
        </div>
      )}
      {platformLookupError && platformIds.length > 0 && (
        <p className="text-xs text-warning" role="status">
          Some platform names could not be resolved right now.
        </p>
      )}

      <div
        role="tablist"
        aria-label="Game content categories"
        className="flex flex-wrap gap-1 border-b border-border-subtle pb-2"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          const counts = countsByTab[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveTab(tab.key);
                setExpandedId(null);
              }}
              className={cn(
                "cursor-pointer rounded-sm px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                active
                  ? "bg-accent text-accent-foreground font-medium"
                  : "text-foreground-secondary hover:bg-surface-2 hover:text-foreground",
              )}
            >
              {tab.label}{" "}
              <span className="ml-1 text-xs opacity-80">
                {tab.key === "REVIEW"
                  ? `(${counts.total})`
                  : counts.selected > 0
                    ? `(${counts.selected}/${counts.total})`
                    : `(${counts.total})`}
              </span>
            </button>
          );
        })}
      </div>

      {activeTab !== "REVIEW" ? (
        <div
          role="tabpanel"
          aria-label={activeTabMeta.label}
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{activeTabMeta.label}</h3>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                const created = makeChild(activeTab);
                onChange([...selected, created]);
                setExpandedId(created.localId);
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Add {activeTabMeta.singular} manually
            </Button>
          </div>

          {!candidatesForTab(activeTab).length &&
          !manualForTab(activeTab).length ? (
            <p className="text-sm text-foreground-muted">
              {activeTabMeta.empty}
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
              {candidatesForTab(activeTab).map((candidate) => {
                const child = childFor(candidate.id);
                const matches = candidateMatches(candidate);
                const conflict = selected.some(
                  (other) =>
                    other.localId !== child?.localId &&
                    Boolean(
                      other.candidateId &&
                      allCandidates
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
                const isOpen = expandedId === candidate.id;
                const form = child
                  ? (forms[child.localId] ??
                    gameChildForm(child.content.destination, child.content))
                  : undefined;
                const canSelect =
                  !disabled &&
                  (Boolean(child) ||
                    (!matches.length &&
                      !conflict &&
                      (!candidate.requiresClassification || canOverride)));
                const displayContent = child?.content ?? candidate.proposed;
                const platformsSummary = formatPlatforms(displayContent);
                const release = releaseLabel(displayContent.release);

                return (
                  <li key={candidate.id} className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex min-w-0 flex-1 items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 accent-accent"
                          checked={Boolean(child)}
                          disabled={!canSelect}
                          onChange={() => selectCandidate(candidate)}
                          aria-label={`Select ${displayContent.name || candidate.proposed.name}`}
                        />
                        <span className="min-w-0">
                          <span className="block break-words text-sm font-medium">
                            {displayContent.name || candidate.proposed.name}
                          </span>
                          <span className="mt-0.5 block text-xs text-foreground-secondary">
                            {[
                              candidate.providerCategory ??
                                destinationLabels[displayContent.destination],
                              release,
                              platformsSummary,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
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
                          setExpandedId(isOpen ? null : candidate.id)
                        }
                      >
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                        {isOpen ? "Close" : child ? "Edit" : "Review details"}
                      </Button>
                    </div>

                    {matches.length > 0 && (
                      <ul className="ml-6 mt-1.5 space-y-1 text-xs text-warning">
                        {matches.map((match) => {
                          const href = matchHref(match);
                          return (
                            <li key={match.key}>
                              {match.deleted
                                ? "This provider entry belongs to a deleted record."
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
                      <p
                        className="ml-6 mt-1.5 text-xs text-danger"
                        role="alert"
                      >
                        Overlaps another selected item. Deselect one before
                        submitting.
                      </p>
                    )}

                    {isOpen && (
                      <div className="ml-6 mt-3 border-t border-border-subtle pt-3">
                        {child ? (
                          <div className="space-y-3">
                            <GameChildFields
                              form={form!}
                              parentTitleId={null}
                              draftMode
                              draftMembership={
                                child.content.destination === "GAME_EDITION"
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
                        ) : (
                          <div className="space-y-2 text-xs text-foreground-secondary">
                            <p>
                              {candidate.proposed.description ||
                                "No provider description available."}
                            </p>
                            {candidate.proposed.destination ===
                              "GAME_VERSION" &&
                              (candidate.proposed.requirements?.length ?? 0) >
                                0 && (
                                <p>
                                  System requirements:{" "}
                                  {candidate.proposed
                                    .requirements!.map(
                                      (req) =>
                                        `${readable(req.platform)} (${readable(req.tier)})`,
                                    )
                                    .join(", ")}
                                </p>
                              )}
                            {canSelect && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => selectCandidate(candidate)}
                              >
                                Select to include &amp; edit
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}

              {manualForTab(activeTab).map((child) => {
                const isOpen = expandedId === child.localId;
                const form =
                  forms[child.localId] ??
                  gameChildForm(child.content.destination, child.content);
                const platformsSummary = formatPlatforms(child.content);
                const release = releaseLabel(child.content.release);
                return (
                  <li key={child.localId} className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-medium">
                          {child.content.name ||
                            `New ${activeTabMeta.singular}`}
                        </p>
                        <p className="text-xs text-foreground-secondary">
                          {[
                            "Entered manually",
                            child.content.destination !== "GAME_EDITION"
                              ? readable(child.content.kind)
                              : null,
                            release,
                            platformsSummary,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedId(isOpen ? null : child.localId)
                        }
                      >
                        {isOpen ? "Close" : "Edit"}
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
                      <div className="mt-3 space-y-3 border-t border-border-subtle pt-3">
                        <GameChildFields
                          form={form}
                          parentTitleId={null}
                          draftMode
                          isManual={!child.candidateId}
                          draftMembership={
                            child.content.destination === "GAME_EDITION"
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
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="Needs review" className="space-y-3">
          {!pendingReviewItems.length ? (
            <p className="text-sm text-foreground-muted">
              {activeTabMeta.empty}
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle">
              {pendingReviewItems.map((item) => {
                const key = providerIdentityKey(item.identity);
                const matches = identityMatches(item.identity);
                const reviewCandidate = item.candidateId
                  ? (data?.reviewCandidates ?? []).find(
                      (candidate) => candidate.id === item.candidateId,
                    )
                  : undefined;
                const childChoices =
                  reviewCandidate?.destinations ??
                  item.destinations.filter(
                    (d): d is GameChildDestination => d !== "TITLE",
                  );
                const reliableDefault =
                  childChoices.length === 1
                    ? childChoices[0]
                    : item.reason === "PARENT_EVIDENCE_REQUIRED" &&
                        reviewCandidate &&
                        childChoices.includes(
                          reviewCandidate.proposed.destination,
                        )
                      ? reviewCandidate.proposed.destination
                      : undefined;
                const selectedDestination =
                  reviewTargets[item.identity.id] ?? reliableDefault;
                const isCommercial =
                  item.reason === "POSSIBLE_COMMERCIAL_PRODUCT";
                const allowsTitle =
                  !isCommercial && item.destinations.includes("TITLE");

                return (
                  <li key={key} className="space-y-2.5 px-3 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-medium">
                          {item.name}
                        </p>
                        <p className="text-xs text-foreground-secondary">
                          {item.providerCategory ?? "Related item"} ·{" "}
                          {reviewReasons[item.reason]}
                        </p>
                      </div>
                      {matches.length === 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() =>
                            setIgnoredReviewKeys((current) =>
                              new Set(current).add(key),
                            )
                          }
                        >
                          Ignore
                        </Button>
                      )}
                    </div>

                    {matches.length > 0 ? (
                      <p className="text-xs text-warning">
                        Already imported as {readable(matches[0]!.destination)}:{" "}
                        {matches[0]!.name}.
                      </p>
                    ) : reviewCandidate &&
                      childChoices.length > 0 &&
                      canOverride ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1 text-xs text-foreground-secondary">
                          Resolve as
                          <Select
                            aria-label={`Resolve ${item.name} as`}
                            value={selectedDestination ?? ""}
                            disabled={disabled}
                            options={[
                              ...(selectedDestination
                                ? []
                                : [
                                    {
                                      value: "",
                                      label: "Select content type…",
                                    },
                                  ]),
                              ...childChoices.map((value) => ({
                                value,
                                label: destinationLabels[value],
                              })),
                            ]}
                            onValueChange={(value) => {
                              if (!value) return;
                              setReviewTargets((current) => ({
                                ...current,
                                [item.identity.id]:
                                  value as GameChildDestination,
                              }));
                            }}
                          />
                        </label>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={disabled || !selectedDestination}
                          onClick={() =>
                            selectedDestination &&
                            resolveReviewCandidate(
                              item,
                              reviewCandidate,
                              selectedDestination,
                            )
                          }
                        >
                          Resolve &amp; include
                        </Button>
                      </div>
                    ) : isCommercial ? (
                      <p className="text-xs text-foreground-muted">
                        Suspected commercial bundle or currency pack. Leave
                        unselected or ignore if it should not be imported.
                      </p>
                    ) : allowsTitle ? (
                      <p className="text-xs text-foreground-muted">
                        May be an independent game rather than part of this
                        title.{" "}
                        <Link
                          className="text-accent-hover underline"
                          href={`/content/new?type=GAME&id=${encodeURIComponent(item.identity.id)}`}
                        >
                          Review in separate import
                        </Link>
                      </p>
                    ) : (
                      <p className="text-xs text-warning">
                        Requires catalogue override permission to resolve.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {ignoredReviewKeys.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
              <span>
                {plural(ignoredReviewKeys.size, "suggestion", "suggestions")}{" "}
                ignored in this session.
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setIgnoredReviewKeys(new Set())}
              >
                Show ignored
              </Button>
            </div>
          )}
          {reviewError && (
            <p className="text-xs text-danger" role="alert">
              {reviewError}
            </p>
          )}
        </div>
      )}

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

      {data &&
        (data.truncated ||
          data.reverseUnavailable ||
          (data.unavailableIds?.length ?? 0) > 0 ||
          (data.steamUnavailable?.length ?? 0) > 0 ||
          (data.steamDeferred?.length ?? 0) > 0) && (
          <div className="space-y-1 text-xs text-foreground-muted">
            {data.truncated && (
              <p>Some related results were omitted. Refresh to check again.</p>
            )}
            {data.reverseUnavailable && (
              <p>
                Provider reverse relationships were unavailable; results may be
                incomplete.
              </p>
            )}
            {data.unavailableIds?.length ? (
              <p>
                {data.unavailableIds.length} provider records could not be
                loaded.
              </p>
            ) : null}
            {data.steamUnavailable?.length ? (
              <p>
                Steam requirements unavailable for{" "}
                {data.steamUnavailable.length} version(s).
              </p>
            ) : null}
            {data.steamDeferred?.length ? (
              <p>
                Steam lookup deferred for {data.steamDeferred.length} additional
                version(s).
              </p>
            ) : null}
          </div>
        )}
    </section>
  );
}

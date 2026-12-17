"use client";

import { cn } from "@townhawll/ui";
import { ArrowUpRight, ChevronDown, ChevronRight, Monitor } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { getCatalogueTitleHref } from "@/components/catalogue/catalogue-format";
import { SectionBlock } from "./section-block";
import type {
  TitleDetailGameAddOn,
  TitleDetailGameEdition,
  TitleDetailGameVersion,
  TitleDetailSystemRequirement,
} from "./title-detail-types";

const PLATFORM_LABELS: Record<
  TitleDetailSystemRequirement["platform"],
  string
> = {
  WINDOWS: "Windows",
  MACOS: "macOS",
  LINUX: "Linux",
};

const TIER_LABELS: Record<TitleDetailSystemRequirement["tier"], string> = {
  MINIMUM: "Minimum",
  RECOMMENDED: "Recommended",
};

const PLATFORM_ORDER: readonly TitleDetailSystemRequirement["platform"][] = [
  "WINDOWS",
  "MACOS",
  "LINUX",
];

function formatMemoryMb(valueMb: number | null | undefined): string | null {
  if (
    typeof valueMb !== "number" ||
    !Number.isFinite(valueMb) ||
    valueMb <= 0
  ) {
    return null;
  }
  if (valueMb >= 1024) {
    const gb = valueMb / 1024;
    return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
  }
  return `${valueMb} MB`;
}

function summarizePlatforms(
  platforms: readonly string[],
  maxVisible = 3,
): string | null {
  if (platforms.length === 0) {
    return null;
  }
  if (platforms.length <= maxVisible) {
    return platforms.join(", ");
  }
  return `${platforms.slice(0, maxVisible).join(", ")} +${platforms.length - maxVisible}`;
}

function RequirementCard({
  requirement,
}: {
  requirement: TitleDetailSystemRequirement;
}) {
  const ram = formatMemoryMb(requirement.ramMb);
  const storage = formatMemoryMb(requirement.storageMb);
  const rows: { label: string; value: string }[] = [];

  if (requirement.os) rows.push({ label: "OS", value: requirement.os });
  if (requirement.cpu)
    rows.push({ label: "Processor", value: requirement.cpu });
  if (requirement.gpu) rows.push({ label: "Graphics", value: requirement.gpu });
  if (ram) rows.push({ label: "Memory", value: ram });
  if (storage) rows.push({ label: "Storage", value: storage });
  if (requirement.directX) {
    rows.push({ label: "DirectX", value: requirement.directX });
  }

  return (
    <div className="rounded-md border border-border-subtle bg-surface-subtle/60 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
        <span className="text-xs font-medium text-foreground">
          {PLATFORM_LABELS[requirement.platform]}
        </span>
        <span className="rounded-sm border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-foreground-muted">
          {TIER_LABELS[requirement.tier]}
        </span>
      </div>

      {rows.length > 0 ? (
        <dl className="space-y-1.5 text-xs">
          {rows.map((row) => (
            <div className="grid grid-cols-[76px_1fr] gap-2" key={row.label}>
              <dt className="text-foreground-subtle">{row.label}</dt>
              <dd className="min-w-0 text-foreground-muted">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {requirement.additionalNotes ? (
        <p className="mt-2.5 border-t border-border-subtle pt-2 text-xs leading-relaxed text-foreground-subtle">
          {requirement.additionalNotes}
        </p>
      ) : null}
    </div>
  );
}

export interface TitleSystemRequirementsSectionProps {
  titleId: string;
  baseRequirements: readonly TitleDetailSystemRequirement[];
  versions: readonly TitleDetailGameVersion[];
  selectedSource?: string;
  onSelectSource?: (source: string) => void;
}

export function TitleSystemRequirementsSection({
  titleId,
  baseRequirements,
  versions,
  selectedSource: controlledSource,
  onSelectSource,
}: TitleSystemRequirementsSectionProps) {
  const headingId = useId();
  const hasAnyRequirements =
    baseRequirements.length > 0 ||
    versions.some((version) => version.requirements.length > 0);

  const defaultSource = useMemo(() => {
    if (baseRequirements.length > 0) {
      return "base";
    }
    const firstWithReqs = versions.find(
      (version) => version.requirements.length > 0,
    );
    return firstWithReqs?.id ?? "base";
  }, [baseRequirements.length, versions]);

  const [selection, setSelection] = useState<{
    titleId: string;
    source: string;
  }>(() => ({ titleId, source: defaultSource }));

  const uncontrolledSource =
    selection.titleId === titleId ? selection.source : defaultSource;

  const activeSource = controlledSource ?? uncontrolledSource;
  const setActiveSource =
    onSelectSource ?? ((source: string) => setSelection({ titleId, source }));

  if (!hasAnyRequirements) {
    return null;
  }

  const selectedVersion =
    activeSource === "base"
      ? null
      : (versions.find((version) => version.id === activeSource) ?? null);

  const activeRequirements = selectedVersion
    ? selectedVersion.requirements
    : baseRequirements;

  const sortedRequirements = [...activeRequirements].sort((a, b) => {
    const platformDiff =
      PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform);
    if (platformDiff !== 0) {
      return platformDiff;
    }
    if (a.tier === b.tier) {
      return 0;
    }
    return a.tier === "MINIMUM" ? -1 : 1;
  });

  return (
    <div
      className="scroll-mt-24 border-t border-border-subtle pt-8"
      id="title-system-requirements"
    >
      <SectionBlock
        action={
          versions.length > 0 ? (
            <div
              aria-label="Select version for system requirements"
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
            >
              <button
                aria-selected={activeSource === "base"}
                className={cn(
                  "rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors duration-fast",
                  activeSource === "base"
                    ? "border-border-strong bg-surface-elevated text-foreground"
                    : "border-border-subtle bg-transparent text-foreground-muted hover:border-border-default hover:text-foreground",
                )}
                onClick={() => setActiveSource("base")}
                role="tab"
                type="button"
              >
                Base Game
              </button>
              {versions.map((version) => {
                const isSelected = activeSource === version.id;
                return (
                  <button
                    aria-selected={isSelected}
                    className={cn(
                      "rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors duration-fast",
                      isSelected
                        ? "border-border-strong bg-surface-elevated text-foreground"
                        : "border-border-subtle bg-transparent text-foreground-muted hover:border-border-default hover:text-foreground",
                    )}
                    key={version.id}
                    onClick={() => setActiveSource(version.id)}
                    role="tab"
                    type="button"
                  >
                    {version.name}
                  </button>
                );
              })}
            </div>
          ) : undefined
        }
        heading="System Requirements"
        headingId={headingId}
      >
        {sortedRequirements.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {sortedRequirements.map((requirement) => (
              <RequirementCard
                key={`${activeSource}-${requirement.platform}-${requirement.tier}`}
                requirement={requirement}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-md border border-border-subtle bg-surface-subtle/40 px-4 py-3 text-xs text-foreground-muted">
            {selectedVersion
              ? "System requirements are not available for this version."
              : "System requirements are not available for the base game."}
          </div>
        )}
      </SectionBlock>
    </div>
  );
}

export interface TitleGameContentSectionsProps {
  titleId: string;
  versions: readonly TitleDetailGameVersion[];
  editions: readonly TitleDetailGameEdition[];
  addOns: readonly TitleDetailGameAddOn[];
  baseRequirements: readonly TitleDetailSystemRequirement[];
}

export function TitleGameContentSections({
  titleId,
  versions,
  editions,
  addOns,
  baseRequirements,
}: TitleGameContentSectionsProps) {
  const versionsHeadingId = useId();
  const editionsHeadingId = useId();
  const addOnsHeadingId = useId();

  const defaultReqSource = useMemo(() => {
    if (baseRequirements.length > 0) {
      return "base";
    }
    const firstWithReqs = versions.find(
      (version) => version.requirements.length > 0,
    );
    return firstWithReqs?.id ?? "base";
  }, [baseRequirements.length, versions]);

  const [uiState, setUiState] = useState<{
    titleId: string;
    versions: Set<string>;
    editions: Set<string>;
    addOns: Set<string>;
    reqSource: string;
  }>(() => ({
    titleId,
    versions: new Set(),
    editions: new Set(),
    addOns: new Set(),
    reqSource: defaultReqSource,
  }));

  const isSameTitle = uiState.titleId === titleId;
  const expandedVersionIds = isSameTitle ? uiState.versions : new Set<string>();
  const expandedEditionIds = isSameTitle ? uiState.editions : new Set<string>();
  const expandedAddOnIds = isSameTitle ? uiState.addOns : new Set<string>();
  const selectedReqSource = isSameTitle ? uiState.reqSource : defaultReqSource;

  const toggleId = (bucket: "versions" | "editions" | "addOns", id: string) => {
    setUiState((prev) => {
      const base =
        prev.titleId === titleId
          ? prev
          : {
              titleId,
              versions: new Set<string>(),
              editions: new Set<string>(),
              addOns: new Set<string>(),
              reqSource: defaultReqSource,
            };
      const nextBucket = new Set(base[bucket]);
      if (nextBucket.has(id)) {
        nextBucket.delete(id);
      } else {
        nextBucket.add(id);
      }
      return { ...base, [bucket]: nextBucket };
    });
  };

  const setSelectedReqSource = (source: string) => {
    setUiState((prev) => {
      const base =
        prev.titleId === titleId
          ? prev
          : {
              titleId,
              versions: new Set<string>(),
              editions: new Set<string>(),
              addOns: new Set<string>(),
              reqSource: defaultReqSource,
            };
      return { ...base, reqSource: source };
    });
  };

  const handleViewVersionRequirements = (versionId: string) => {
    setSelectedReqSource(versionId);
    const el = document.getElementById("title-system-requirements");
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <>
      {versions.length > 0 ? (
        <div className="border-t border-border-subtle pt-8">
          <SectionBlock heading="Versions" headingId={versionsHeadingId}>
            <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-subtle/30">
              {versions.map((version) => {
                const isExpanded = expandedVersionIds.has(version.id);
                const platformSummary = summarizePlatforms(
                  version.platformReleases.map((rel) => rel.platform.name),
                );
                return (
                  <div key={version.id}>
                    <button
                      aria-expanded={isExpanded}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-fast hover:bg-surface-hover/50"
                      onClick={() => toggleId("versions", version.id)}
                      type="button"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {version.name}
                          </span>
                          <span className="rounded-sm border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-foreground-muted">
                            {version.kindLabel}
                          </span>
                        </div>
                        {version.releaseDateLabel || platformSummary ? (
                          <p className="mt-0.5 truncate text-xs text-foreground-subtle">
                            {[version.releaseDateLabel, platformSummary]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      )}
                    </button>

                    {isExpanded ? (
                      <div className="space-y-3 border-t border-border-subtle bg-surface-subtle/50 px-4 py-3 text-xs">
                        {version.description ? (
                          <p className="leading-relaxed text-foreground-muted">
                            {version.description}
                          </p>
                        ) : null}

                        {version.platformReleases.length > 0 ? (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">
                              Platform releases
                            </p>
                            <div className="grid gap-1.5 sm:grid-cols-2">
                              {version.platformReleases.map((release) => (
                                <div
                                  className="flex items-center justify-between gap-2 rounded-sm border border-border-subtle bg-surface-base/60 px-2.5 py-1.5"
                                  key={release.platform.slug}
                                >
                                  <span className="font-medium text-foreground">
                                    {release.platform.name}
                                  </span>
                                  <span className="text-foreground-subtle">
                                    {[
                                      release.releaseDateLabel,
                                      release.releaseStatusLabel,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ") || "Available"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {version.requirements.length > 0 ? (
                          <div>
                            <button
                              className="inline-flex items-center gap-1.5 rounded-sm border border-border-subtle px-2.5 py-1 text-xs font-medium text-foreground transition-colors duration-fast hover:border-border-strong hover:bg-surface-elevated"
                              onClick={() =>
                                handleViewVersionRequirements(version.id)
                              }
                              type="button"
                            >
                              <Monitor className="h-3.5 w-3.5 text-foreground-muted" />
                              View system requirements
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </SectionBlock>
        </div>
      ) : null}

      {editions.length > 0 ? (
        <div className="border-t border-border-subtle pt-8">
          <SectionBlock heading="Editions" headingId={editionsHeadingId}>
            <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-subtle/30">
              {editions.map((edition) => {
                const hasExplicitIncludedContent =
                  Boolean(edition.version) ||
                  edition.includedExpansions.length > 0 ||
                  edition.includedAddOns.length > 0;
                const hasExpandableDetails =
                  Boolean(edition.description) || hasExplicitIncludedContent;
                const isExpanded =
                  hasExpandableDetails && expandedEditionIds.has(edition.id);
                const platformSummary = summarizePlatforms(edition.platforms);

                if (!hasExpandableDetails) {
                  return (
                    <div
                      className="flex items-center justify-between gap-3 px-4 py-3"
                      key={edition.id}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-medium text-foreground">
                          {edition.name}
                        </span>
                        {edition.releaseDateLabel || platformSummary ? (
                          <p className="mt-0.5 truncate text-xs text-foreground-subtle">
                            {[edition.releaseDateLabel, platformSummary]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={edition.id}>
                    <button
                      aria-expanded={isExpanded}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-fast hover:bg-surface-hover/50"
                      onClick={() => toggleId("editions", edition.id)}
                      type="button"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-medium text-foreground">
                          {edition.name}
                        </span>
                        {edition.releaseDateLabel || platformSummary ? (
                          <p className="mt-0.5 truncate text-xs text-foreground-subtle">
                            {[edition.releaseDateLabel, platformSummary]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      )}
                    </button>

                    {isExpanded ? (
                      <div className="space-y-3 border-t border-border-subtle bg-surface-subtle/50 px-4 py-3 text-xs">
                        {edition.description ? (
                          <p className="leading-relaxed text-foreground-muted">
                            {edition.description}
                          </p>
                        ) : null}

                        {hasExplicitIncludedContent ? (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">
                              Included content
                            </p>
                            <ul className="space-y-1 text-foreground-muted">
                              {edition.version ? (
                                <li className="flex items-center gap-2">
                                  <span className="h-1 w-1 rounded-full bg-foreground-subtle" />
                                  <span>
                                    {edition.version.name} (
                                    {edition.version.kindLabel})
                                  </span>
                                </li>
                              ) : null}

                              {edition.includedExpansions.map((expansion) => (
                                <li
                                  className="flex items-center gap-2"
                                  key={expansion.id}
                                >
                                  <span className="h-1 w-1 rounded-full bg-foreground-subtle" />
                                  <Link
                                    className="inline-flex items-center gap-1 text-foreground underline-offset-4 hover:underline"
                                    href={getCatalogueTitleHref(
                                      expansion.kind,
                                      expansion.slug,
                                    )}
                                  >
                                    <span>{expansion.title}</span>
                                    <ArrowUpRight className="h-3 w-3 text-foreground-subtle" />
                                  </Link>
                                </li>
                              ))}

                              {edition.includedAddOns.map((addOn) => (
                                <li
                                  className="flex items-center gap-2"
                                  key={addOn.id}
                                >
                                  <span className="h-1 w-1 rounded-full bg-foreground-subtle" />
                                  <span>
                                    {addOn.name} ({addOn.kindLabel})
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </SectionBlock>
        </div>
      ) : null}

      {addOns.length > 0 ? (
        <div className="border-t border-border-subtle pt-8">
          <SectionBlock
            heading="DLC & Additional Content"
            headingId={addOnsHeadingId}
          >
            <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-subtle/30">
              {addOns.map((addOn) => {
                const hasDescription = Boolean(addOn.description);
                const isExpanded =
                  hasDescription && expandedAddOnIds.has(addOn.id);

                if (!hasDescription) {
                  return (
                    <div
                      className="flex items-center justify-between gap-3 px-4 py-3"
                      key={addOn.id}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {addOn.name}
                          </span>
                          <span className="rounded-sm border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-foreground-muted">
                            {addOn.kindLabel}
                          </span>
                        </div>
                        {addOn.releaseDateLabel ? (
                          <p className="mt-0.5 text-xs text-foreground-subtle">
                            {addOn.releaseDateLabel}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={addOn.id}>
                    <button
                      aria-expanded={isExpanded}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-fast hover:bg-surface-hover/50"
                      onClick={() => toggleId("addOns", addOn.id)}
                      type="button"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {addOn.name}
                          </span>
                          <span className="rounded-sm border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-foreground-muted">
                            {addOn.kindLabel}
                          </span>
                        </div>
                        {addOn.releaseDateLabel ? (
                          <p className="mt-0.5 text-xs text-foreground-subtle">
                            {addOn.releaseDateLabel}
                          </p>
                        ) : null}
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-foreground-subtle" />
                      )}
                    </button>
                    {isExpanded ? (
                      <div className="border-t border-border-subtle bg-surface-subtle/50 px-4 py-3 text-xs leading-relaxed text-foreground-muted">
                        {addOn.description}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </SectionBlock>
        </div>
      ) : null}

      <TitleSystemRequirementsSection
        baseRequirements={baseRequirements}
        onSelectSource={setSelectedReqSource}
        selectedSource={selectedReqSource}
        titleId={titleId}
        versions={versions}
      />
    </>
  );
}

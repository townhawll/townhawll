"use client";

import { useState } from "react";
import {
  gameChildInputSchema,
  type GameChildDestination,
  type GameChildInput,
} from "@townhawll/content/game-child-contracts";
import {
  CatalogueFields,
  CatalogueRows,
  readable,
  type EditableRow,
  type Field,
  type Values,
} from "../catalogue/catalogue-fields";
import {
  sections,
  sectionValue,
  serializeFields,
} from "../catalogue/catalogue-sections";
import { Group, SectionHeading } from "../editorial/fields";
import { Button, Input } from "@townhawll/ui";
import { GameContentPicker } from "./game-content-picker";
import {
  gameChildrenEndpoint,
  gameContentRequest,
} from "./game-content-client";

const basics: Field[] = [
  { key: "name", label: "Name", required: true },
  {
    key: "release",
    label: "Release date",
    kind: "release",
    help: "Leave blank if unknown. Enter YYYY-MM-DD, YYYY-MM, YYYY-Qn or YYYY.",
  },
  { key: "description", label: "Description (optional)", kind: "long" },
];
const versionKind: Field = {
  key: "kind",
  label: "Version kind",
  options: ["TECHNICAL", "REMASTER", "ENHANCED"],
  required: true,
};
const addOnKind: Field = {
  key: "kind",
  label: "Add-on kind",
  options: ["DLC", "SMALL_EXPANSION", "BONUS_CONTENT"],
  required: true,
};
const platformSection = sections.Releases.find(
  ({ key }) => key === "platforms",
)!;
const requirementSection = sections.Releases.find(
  ({ key }) => key === "requirements",
)!;
function basicFields(destination: GameChildDestination) {
  return destination === "GAME_VERSION"
    ? [...basics, versionKind]
    : destination === "GAME_ADD_ON"
      ? [...basics, addOnKind]
      : basics;
}
function rows(items: readonly Values[] = []): EditableRow[] {
  return items.map((values, index) => ({ key: String(index), values }));
}
function text(value: Values[string] | undefined) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}
type ReleaseValue = Extract<
  Values[string],
  { precision: "DAY" | "MONTH" | "QUARTER" | "YEAR" }
>;
function isReleaseValue(
  value: Values[string] | undefined,
): value is ReleaseValue {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "precision" in value,
  );
}
function releaseText(value: Values[string] | undefined) {
  if (!isReleaseValue(value)) return "";
  if (value.precision === "DAY") return value.date;
  if (value.precision === "MONTH")
    return `${value.year}-${String(value.month).padStart(2, "0")}`;
  if (value.precision === "QUARTER") return `${value.year}-Q${value.quarter}`;
  return value.precision === "YEAR" ? String(value.year) : "";
}

export type GameChildForm = {
  destination: GameChildDestination;
  values: Values;
  platforms: EditableRow[];
  requirements: EditableRow[];
  versionId: string | null;
  platformIds: string[];
  expansionIds: string[];
  addOnIds: string[];
};
export type DraftMembership = {
  versions: readonly { id: string; name: string }[];
  addOns: readonly { id: string; name: string }[];
  expansions: readonly { id: string; name: string }[];
  versionLocalId?: string | undefined;
  addOnLocalIds: readonly string[];
  expansionIds: readonly string[];
  onVersionChange: (id: string | undefined) => void;
  onAddOnsChange: (ids: string[]) => void;
  onExpansionsChange: (ids: string[]) => void;
};

function DraftMembershipPicker({
  label,
  options,
  selected,
  single = false,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly { id: string; name: string }[];
  selected: readonly string[];
  single?: boolean;
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
  const byId = new Map(options.map((option) => [option.id, option]));
  const choices = options.filter(
    ({ id, name }) =>
      !selected.includes(id) &&
      (!normalized || name.toLocaleLowerCase().includes(normalized)),
  );
  return (
    <div className="min-w-0 space-y-2">
      <label className="grid gap-1.5 text-sm text-foreground-secondary">
        {label}
        <Input
          value={query}
          maxLength={120}
          placeholder={`Search ${label.toLowerCase()}`}
          disabled={disabled || !options.length}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {selected.map((id) => (
            <li
              key={id}
              className="flex max-w-full items-center gap-1 rounded-md bg-surface-2 px-2 text-sm"
            >
              <span className="truncate">
                {byId.get(id)?.name ?? "Unavailable content"}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                aria-label={`Remove ${byId.get(id)?.name ?? "unavailable content"}`}
                onClick={() =>
                  onChange(selected.filter((saved) => saved !== id))
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && !disabled && (
        <ul className="max-h-40 overflow-auto rounded-md border border-border-subtle p-1">
          {choices.length ? (
            choices.map(({ id, name }) => (
              <li key={id}>
                <button
                  type="button"
                  className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                  onClick={() => {
                    onChange(single ? [id] : [...selected, id]);
                    setQuery("");
                  }}
                >
                  {name}
                </button>
              </li>
            ))
          ) : (
            <li className="px-2 py-1.5 text-xs text-foreground-muted">
              No matching content.
            </li>
          )}
        </ul>
      )}
      {!options.length && (
        <p className="text-xs text-foreground-muted">
          No eligible content is available.
        </p>
      )}
    </div>
  );
}

async function searchDraftPlatforms(
  kind: string,
  query: string,
  signal: AbortSignal,
) {
  if (kind !== "platform") return [];
  return gameContentRequest<{ id: string; name: string }[]>(
    gameChildrenEndpoint,
    { action: "lookup", input: { kind, query } },
    signal,
  );
}
export function gameChildForm(
  destination: GameChildDestination,
  input?: GameChildInput,
  defaults?: Values,
  kind?: string,
): GameChildForm {
  const matching = input?.destination === destination ? input : undefined;
  return {
    destination,
    values: {
      ...defaults,
      ...(input && {
        name: input.name,
        description: input.description,
        release: input.release,
      }),
      kind:
        matching && "kind" in matching
          ? matching.kind
          : (kind ?? (destination === "GAME_VERSION" ? "TECHNICAL" : "DLC")),
    },
    platforms: rows(
      matching?.destination === "GAME_VERSION" ? matching.platforms : [],
    ),
    requirements: rows(
      matching?.destination === "GAME_VERSION" ? matching.requirements : [],
    ),
    versionId:
      matching?.destination === "GAME_EDITION"
        ? (matching.versionId ?? null)
        : null,
    platformIds:
      matching?.destination === "GAME_EDITION"
        ? (matching.platformIds ?? [])
        : [],
    expansionIds:
      matching?.destination === "GAME_EDITION"
        ? (matching.expansionIds ?? [])
        : [],
    addOnIds:
      matching?.destination === "GAME_EDITION" ? (matching.addOnIds ?? []) : [],
  };
}

export function parseGameChildForm(form: GameChildForm) {
  const { destination, values } = form;
  return gameChildInputSchema.safeParse({
    ...serializeFields(basicFields(destination), values),
    destination,
    ...(destination === "GAME_VERSION" && {
      platforms: sectionValue(platformSection, form.platforms),
      requirements: sectionValue(requirementSection, form.requirements),
    }),
    ...(destination === "GAME_EDITION" && {
      versionId: form.versionId,
      platformIds: form.platformIds,
      expansionIds: form.expansionIds,
      addOnIds: form.addOnIds,
    }),
  });
}

export function GameChildFields({
  form,
  parentTitleId,
  draftMode = false,
  isManual = false,
  draftMembership,
  platformNames = {},
  hasSteamRequirements = false,
  disabled,
  onChange,
}: {
  form: GameChildForm;
  parentTitleId: string | null;
  draftMode?: boolean;
  isManual?: boolean;
  draftMembership?: DraftMembership | undefined;
  platformNames?: Record<string, string> | undefined;
  hasSteamRequirements?: boolean | undefined;
  disabled: boolean;
  onChange: (form: GameChildForm) => void;
}) {
  const endpoint = parentTitleId
    ? `/api/content/catalogue/${parentTitleId}`
    : "";
  const providerDetail = (values: Values) =>
    values.importOrigin === "PROVIDER"
      ? "Suggested from the imported record"
      : "Entered or edited by an administrator";
  return (
    <div className="space-y-5">
      {form.destination === "GAME_VERSION" ? (
        <>
          <SectionHeading
            title="Game version details"
            description="Review the release information for this specific version."
          />
          <Group title="Basics">
            <p className="text-xs leading-5 text-foreground-muted">
              {isManual
                ? "Entered manually by an administrator. Confirm all details before saving."
                : "Values from the imported record are editable. Confirm them before saving."}
            </p>
            <CatalogueFields
              fields={basicFields(form.destination)}
              values={form.values}
              endpoint={endpoint}
              disabled={disabled}
              onChange={(values) => onChange({ ...form, values })}
            />
          </Group>
          {(parentTitleId || draftMode) && (
            <Group title="Platform availability">
              <p className="text-xs leading-5 text-foreground-muted">
                {isManual
                  ? "Add supported platforms, release dates, and statuses for this version."
                  : "Platform suggestions come from the imported record. Confirm release dates and status for this version."}
              </p>
              <CatalogueRows
                rows={form.platforms}
                fields={platformSection.fields}
                endpoint={endpoint}
                {...(draftMode && { searchEntities: searchDraftPlatforms })}
                disabled={disabled}
                addLabel="Add platform"
                rowSummary={(values) => {
                  const platformId = text(values.platformId);
                  const platform =
                    text(values.platformName) ||
                    platformNames[platformId] ||
                    "Platform release";
                  return [
                    platform,
                    releaseText(values.release),
                    readable(text(values.releaseStatus)),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                }}
                rowDetail={providerDetail}
                onChange={(platforms) => onChange({ ...form, platforms })}
              />
            </Group>
          )}
          {(parentTitleId || draftMode) && (
            <Group title="System requirements">
              {hasSteamRequirements && (
                <p className="text-xs leading-5 text-foreground-muted">
                  Requirements are prefilled only from the confirmed Steam app
                  for this imported record. Verify they match this release.
                </p>
              )}
              <CatalogueRows
                rows={form.requirements}
                fields={requirementSection.fields}
                endpoint={endpoint}
                disabled={disabled}
                addLabel="Add requirement set"
                rowSummary={(values) =>
                  `${readable(text(values.platform))} — ${readable(
                    text(values.tier),
                  )}`
                }
                rowDetail={providerDetail}
                onChange={(requirements) => onChange({ ...form, requirements })}
              />
            </Group>
          )}
        </>
      ) : form.destination === "GAME_EDITION" ? (
        <>
          <SectionHeading
            title="Game edition details"
            description="Describe the commercial edition and its included content."
          />
          <Group title="Basics">
            <p className="text-xs leading-5 text-foreground-muted">
              {isManual
                ? "Entered manually by an administrator. Confirm all details before saving."
                : "Values from the imported record are editable. Confirm them before saving."}
            </p>
            <CatalogueFields
              fields={basicFields(form.destination)}
              values={form.values}
              endpoint={endpoint}
              disabled={disabled}
              onChange={(values) => onChange({ ...form, values })}
            />
          </Group>
          {(parentTitleId || draftMode) && (
            <Group title="Included content">
              <p className="text-xs leading-5 text-foreground-muted">
                The base game is included. Leave optional content blank when it
                is not specified.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {draftMembership ? (
                  <DraftMembershipPicker
                    label="Associated version"
                    options={draftMembership.versions}
                    selected={
                      draftMembership.versionLocalId
                        ? [draftMembership.versionLocalId]
                        : []
                    }
                    single
                    disabled={disabled}
                    onChange={([versionLocalId]) =>
                      draftMembership.onVersionChange(versionLocalId)
                    }
                  />
                ) : (
                  <GameContentPicker
                    kind="version"
                    label="Associated version"
                    single
                    parentTitleId={parentTitleId ?? undefined}
                    disabled={disabled}
                    ids={form.versionId ? [form.versionId] : []}
                    onChange={([versionId]) =>
                      onChange({ ...form, versionId: versionId ?? null })
                    }
                  />
                )}
                <GameContentPicker
                  kind="platform"
                  label="Supported platforms"
                  disabled={disabled}
                  ids={form.platformIds}
                  onChange={(platformIds) => onChange({ ...form, platformIds })}
                />
                {draftMembership ? (
                  <>
                    <DraftMembershipPicker
                      label="Included expansions"
                      options={draftMembership.expansions}
                      selected={draftMembership.expansionIds}
                      disabled={disabled}
                      onChange={draftMembership.onExpansionsChange}
                    />
                    <DraftMembershipPicker
                      label="Included add-ons"
                      options={draftMembership.addOns}
                      selected={draftMembership.addOnLocalIds}
                      disabled={disabled}
                      onChange={draftMembership.onAddOnsChange}
                    />
                  </>
                ) : (
                  <>
                    <GameContentPicker
                      kind="expansion"
                      label="Included expansions"
                      parentTitleId={parentTitleId ?? undefined}
                      disabled={disabled}
                      ids={form.expansionIds}
                      onChange={(expansionIds) =>
                        onChange({ ...form, expansionIds })
                      }
                    />
                    <GameContentPicker
                      kind="addOn"
                      label="Included add-ons"
                      parentTitleId={parentTitleId ?? undefined}
                      disabled={disabled}
                      ids={form.addOnIds}
                      onChange={(addOnIds) => onChange({ ...form, addOnIds })}
                    />
                  </>
                )}
              </div>
            </Group>
          )}
        </>
      ) : (
        <>
          <SectionHeading
            title="Add-on details"
            description="Add-ons cover DLC, small expansions and bonus content."
          />
          <Group title="Basics">
            <p className="text-xs leading-5 text-foreground-muted">
              {isManual
                ? "Entered manually by an administrator. Confirm all details before saving."
                : "Values from the imported record are editable. Confirm them before saving."}
            </p>
            <CatalogueFields
              fields={basicFields(form.destination)}
              values={form.values}
              endpoint={endpoint}
              disabled={disabled}
              onChange={(values) => onChange({ ...form, values })}
            />
          </Group>
        </>
      )}
    </div>
  );
}

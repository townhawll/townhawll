"use client";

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
import { GameContentPicker } from "./game-content-picker";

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
  platformNames = {},
  hasSteamRequirements = false,
  disabled,
  onChange,
}: {
  form: GameChildForm;
  parentTitleId: string | null;
  platformNames?: Record<string, string> | undefined;
  hasSteamRequirements?: boolean | undefined;
  disabled: boolean;
  onChange: (form: GameChildForm) => void;
}) {
  const endpoint = `/api/content/catalogue/${parentTitleId ?? ""}`;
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
              Values from the imported record are editable. Confirm them before
              saving.
            </p>
            <CatalogueFields
              fields={basicFields(form.destination)}
              values={form.values}
              endpoint={endpoint}
              disabled={disabled}
              onChange={(values) => onChange({ ...form, values })}
            />
          </Group>
          {parentTitleId && (
            <Group title="Platform availability">
              <p className="text-xs leading-5 text-foreground-muted">
                Platform suggestions come from the imported record. Confirm
                release dates and status for this version.
              </p>
              <CatalogueRows
                rows={form.platforms}
                fields={platformSection.fields}
                endpoint={endpoint}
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
          {parentTitleId && (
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
              Values from the imported record are editable. Confirm them before
              saving.
            </p>
            <CatalogueFields
              fields={basicFields(form.destination)}
              values={form.values}
              endpoint={endpoint}
              disabled={disabled}
              onChange={(values) => onChange({ ...form, values })}
            />
          </Group>
          {parentTitleId && (
            <Group title="Included content">
              <p className="text-xs leading-5 text-foreground-muted">
                The base game is included. Leave optional content blank when it
                is not specified.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <GameContentPicker
                  kind="version"
                  label="Associated version"
                  single
                  parentTitleId={parentTitleId}
                  disabled={disabled}
                  ids={form.versionId ? [form.versionId] : []}
                  onChange={([versionId]) =>
                    onChange({ ...form, versionId: versionId ?? null })
                  }
                />
                <GameContentPicker
                  kind="platform"
                  label="Supported platforms"
                  disabled={disabled}
                  ids={form.platformIds}
                  onChange={(platformIds) => onChange({ ...form, platformIds })}
                />
                <GameContentPicker
                  kind="expansion"
                  label="Included expansions"
                  parentTitleId={parentTitleId}
                  disabled={disabled}
                  ids={form.expansionIds}
                  onChange={(expansionIds) =>
                    onChange({ ...form, expansionIds })
                  }
                />
                <GameContentPicker
                  kind="addOn"
                  label="Included add-ons"
                  parentTitleId={parentTitleId}
                  disabled={disabled}
                  ids={form.addOnIds}
                  onChange={(addOnIds) => onChange({ ...form, addOnIds })}
                />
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
              Values from the imported record are editable. Confirm them before
              saving.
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

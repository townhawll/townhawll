"use client";

import { useId, useRef, useState } from "react";
import { Clipboard, X } from "lucide-react";
import { values } from "@townhawll/content/editorial";
import {
  COUNTRY_OPTIONS,
  countryName,
} from "@townhawll/integrations/normalization";
import {
  availableResearchCategories,
  availableResearchGroups,
  BIOGRAPHY_BATCH_SIZE,
  DEFAULT_RESEARCH_REGION,
  isRegionalResearch,
  buildResearchPrompt,
  researchCategories,
  researchGroups,
  researchPeople,
  researchScopes,
  scopedFeaturedPeople,
  type ResearchContext,
  type ResearchOptions,
} from "../../lib/editorial-research";
import { EditorButton as Button, SelectField, TextField } from "./fields";

function ScopeChoices<T extends string | number>({
  label,
  choices,
  selected = [],
  onChange,
}: {
  label: string;
  choices: readonly { value: T; label: string }[];
  selected?: readonly T[] | undefined;
  onChange: (next: T[]) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium">{label}</legend>
      {choices.length ? (
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {choices.map(({ value, label: name }) => (
            <label
              key={value}
              className="flex min-h-7 items-center gap-2 text-sm"
            >
              <input
                type="checkbox"
                className="accent-foreground"
                checked={selected.includes(value)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...selected, value]
                      : selected.filter((item) => item !== value),
                  )
                }
              />
              {name}
            </label>
          ))}
        </div>
      ) : (
        <p className="text-sm text-foreground-muted">
          No options are available in this draft.
        </p>
      )}
    </fieldset>
  );
}

const screenAccess = [
  "All access types",
  "Subscription",
  "Free or ad-supported",
  "Rental",
  "Purchase",
];
const gameAccess = [
  "All access types",
  "Storefront purchase",
  "Subscription",
  "Free to play",
];

function ResearchScope({
  context,
  options,
  change,
}: {
  context: ResearchContext;
  options: ResearchOptions;
  change: (patch: Partial<ResearchOptions>) => void;
}) {
  const { candidate } = context;
  const { category, scope = "all" } = options;
  const type = candidate.title.type;
  const presets: Readonly<Record<string, string>> | undefined =
    researchScopes[category as keyof typeof researchScopes];
  const platforms =
    "game" in candidate
      ? [
          ...new Set(
            values(candidate.game.platforms).flatMap((platform) =>
              platform.name.state === "known" ? [platform.name.value] : [],
            ),
          ),
        ]
      : [];
  const people =
    category === "person" || category === "featured"
      ? researchPeople(context, category === "featured")
      : [];
  const batches =
    category === "featured"
      ? Math.ceil(
          scopedFeaturedPeople(context, options).length / BIOGRAPHY_BATCH_SIZE,
        )
      : 0;
  const regionScope = isRegionalResearch(category);
  const platformScope =
    type === "GAME" &&
    (category === "availability" ||
      category === "release" ||
      (category === "technical" && scope !== "pc"));
  return (
    <div className="space-y-3">
      {presets && (
        <SelectField
          label="Scope"
          value={scope}
          options={Object.keys(presets)}
          optionLabel={(key) => presets[key] ?? key}
          onChange={(value) => change({ scope: value, batch: 0 })}
        />
      )}
      {scope === "groups" && (
        <ScopeChoices
          label="Field groups"
          choices={availableResearchGroups(type).map((group) => ({
            value: group,
            label: researchGroups[group],
          }))}
          selected={options.groups}
          onChange={(groups) => change({ groups })}
        />
      )}
      {category === "person" && (
        <SelectField
          label="Contributor"
          value={options.people?.[0] ?? "none"}
          options={["none", ...people.map(({ key }) => key)]}
          optionLabel={(key) =>
            people.find((person) => person.key === key)?.label ??
            "Choose a contributor"
          }
          onChange={(key) => change({ people: key === "none" ? [] : [key] })}
        />
      )}
      {category === "featured" && scope === "selected" && (
        <ScopeChoices
          label="Featured contributors"
          choices={people.map(({ key, label }) => ({ value: key, label }))}
          selected={options.people}
          onChange={(people) => change({ people, batch: 0 })}
        />
      )}
      {category === "featured" && batches > 1 && (
        <SelectField
          label="Biography batch"
          value={String(options.batch ?? 0)}
          options={Array.from({ length: batches }, (_, index) => String(index))}
          optionLabel={(index) =>
            "Batch " + (Number(index) + 1) + " of " + batches
          }
          onChange={(index) => change({ batch: Number(index) })}
        />
      )}
      {category === "seasons" && scope === "selected" && (
        <ScopeChoices
          label="Seasons"
          choices={values(candidate.seasons).map(({ seasonNumber, name }) => ({
            value: seasonNumber,
            label: "Season " + seasonNumber + (name ? " · " + name : ""),
          }))}
          selected={options.seasons}
          onChange={(seasons) => change({ seasons })}
        />
      )}
      {(regionScope || platformScope) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {regionScope && (
            <SelectField
              label="Country or region"
              value={
                options.regions === ""
                  ? "any"
                  : (options.regions ?? DEFAULT_RESEARCH_REGION)
              }
              options={[
                ...(category === "availability" ? [] : ["any"]),
                ...COUNTRY_OPTIONS.map(({ code }) => code),
              ]}
              optionLabel={(code) =>
                code === "any" ? "Any region" : countryName(code)
              }
              onChange={(regions) =>
                change({ regions: regions === "any" ? "" : regions })
              }
            />
          )}
          {category === "availability" && (
            <SelectField
              label="Access type"
              value={options.access ?? "All access types"}
              options={type === "GAME" ? gameAccess : screenAccess}
              optionLabel={(value) => value}
              onChange={(access) => change({ access })}
            />
          )}
          {platformScope && platforms.length > 0 && (
            <SelectField
              label="Platform"
              value={options.platform ?? "all"}
              options={["all", ...platforms]}
              optionLabel={(value) =>
                value === "all" ? "All platforms" : value
              }
              onChange={(platform) => change({ platform })}
            />
          )}
        </div>
      )}
      {category === "claim" && (
        <TextField
          label="Public factual claim"
          multiline
          maxLength={1200}
          placeholder="For example: The first season has eight episodes."
          value={options.claim ?? ""}
          onChange={(claim) => change({ claim })}
        />
      )}
    </div>
  );
}

function emptyPrompt(
  context: ResearchContext,
  { category, scope }: ResearchOptions,
) {
  if (!context.document.edits.canonical.title.trim())
    return "Enter a title in Basics to generate a prompt.";
  if (category === "claim") return "Enter the claim you want verified.";
  if (scope === "groups")
    return "Choose at least one field group with available details.";
  if (category === "person") return "Choose a credited contributor.";
  if (category === "featured")
    return "Select featured contributors in People & links, then choose whom to research.";
  if (category === "seasons" && scope === "selected")
    return "Choose at least one season.";
  if (scope === "missing")
    return "No missing or uncertain fields were identified.";
  if (category === "taxonomy")
    return "The approved vocabulary for this scope is unavailable.";
  return "There are no editorial values to verify in this scope.";
}

export function ResearchPrompts({ context }: { context: ResearchContext }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ResearchOptions>({
    category: "complete",
  });
  const [feedback, setFeedback] = useState<{
    prompt: string;
    text: string;
  } | null>(null);
  const prompt = open ? buildResearchPrompt(context, options) : "";
  async function copy() {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setFeedback({ prompt, text: "Prompt copied." });
    } catch {
      setFeedback({
        prompt,
        text: "Could not copy the prompt. Check clipboard access and try again.",
      });
    }
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        AI Research Prompts
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        onClose={() => {
          setOpen(false);
          setFeedback(null);
        }}
        className="m-auto max-h-[90dvh] w-[min(44rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-4 text-foreground shadow-overlay backdrop:bg-black/70 sm:p-5"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id={heading} className="text-base font-semibold">
            AI Research Prompts
          </h2>
          <Button
            variant="ghost"
            aria-label="Close research prompts"
            onClick={() => dialog.current?.close()}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {open && (
          <div className="space-y-3">
            <SelectField
              label="Research task"
              value={options.category}
              options={availableResearchCategories(
                context.candidate.title.type,
              )}
              optionLabel={(key) => researchCategories[key]}
              onChange={(category) => {
                setOptions({ category });
                setFeedback(null);
              }}
            />
            <ResearchScope
              context={context}
              options={options}
              change={(patch) => {
                setOptions((previous) => ({ ...previous, ...patch }));
                setFeedback(null);
              }}
            />
            {!prompt && (
              <p className="text-xs text-foreground-muted">
                {emptyPrompt(context, options)}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={!prompt} onClick={() => void copy()}>
                <Clipboard className="size-3.5" aria-hidden="true" />
                Copy prompt
              </Button>
              <p role="status" className="text-xs text-foreground-muted">
                {feedback?.prompt === prompt ? feedback.text : ""}
              </p>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

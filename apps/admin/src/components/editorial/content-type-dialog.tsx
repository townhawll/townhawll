"use client";

import { useState, type RefObject } from "react";
import {
  canonicalGameTypeSchema,
  type GameChildDestination,
  type GameImportClassification,
} from "@townhawll/content/game-child-contracts";
import type { EditorialDraft } from "@townhawll/content/editorial-contracts";
import { Select, Spinner } from "@townhawll/ui";
import { readable } from "../catalogue/catalogue-fields";
import { GameContentPicker } from "../game-content/game-content-picker";
import type { GameImportPlan } from "../game-content/game-import-editor";
import { EditorButton as Button, TextField } from "./fields";

type Destination = GameImportPlan["destination"];
type Kind = (typeof canonicalGameTypeSchema.options)[number];

const options: readonly {
  destination: Destination;
  title: string;
  description: string;
}[] = [
  {
    destination: "TITLE",
    title: "Independent game",
    description:
      "A standalone game, remake, or major expansion with its own catalogue page.",
  },
  {
    destination: "GAME_VERSION",
    title: "Version or remaster",
    description:
      "A remaster or enhanced release belonging to an existing game.",
  },
  {
    destination: "GAME_EDITION",
    title: "Commercial edition",
    description:
      "A Deluxe, Ultimate, or Collector edition of an existing game.",
  },
  {
    destination: "GAME_ADD_ON",
    title: "DLC or small expansion",
    description:
      "Downloadable content or a minor expansion for an existing game.",
  },
];

export function ContentTypeDialog({
  dialogRef,
  plan,
  draft,
  canOverride,
  dirty,
  busy,
  onClose,
  onConfirm,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  plan: GameImportPlan;
  draft: EditorialDraft;
  canOverride: boolean;
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (input: {
    classification: GameImportClassification;
    reason?: string;
  }) => Promise<void>;
}) {
  const initialKindParse = canonicalGameTypeSchema.safeParse(
    plan.suggestion?.type === "DLC" ? "EXPANSION" : plan.suggestion?.type,
  );
  const suggestedKind: Kind = initialKindParse.success
    ? initialKindParse.data
    : "MAIN_GAME";
  const editedKindParse = canonicalGameTypeSchema.safeParse(
    draft.document.edits.changes.gameMetadata?.gameType,
  );
  const currentKind: Kind = editedKindParse.success
    ? editedKindParse.data
    : (plan.canonicalClassification?.kind ?? suggestedKind);

  const [destination, setDestination] = useState<Destination>(plan.destination);
  const [kind, setKind] = useState<Kind>(currentKind);
  const [parentTitleId, setParentTitleId] = useState<string | null>(
    plan.parentTitleId ??
      (plan.parent.status === "RESOLVED"
        ? (plan.parent.candidates[0]?.id ?? null)
        : null),
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const needsOverride = Boolean(
    !plan.suggestion?.choices.includes(destination) ||
    (plan.suggestion && plan.suggestion.choices.length > 1) ||
    (plan.suggestion?.type === "OTHER" &&
      plan.suggestion.choices[0] === "TITLE") ||
    (destination === "TITLE" && kind !== suggestedKind) ||
    (destination !== "TITLE" &&
      parentTitleId &&
      (plan.parent.status !== "RESOLVED" ||
        parentTitleId !== plan.parent.candidates[0]?.id)),
  );

  const providerParentIds = new Set(
    plan.parent.candidates.map((candidate) => candidate.id),
  );
  const manualParent = Boolean(
    parentTitleId && !providerParentIds.has(parentTitleId),
  );
  const switchingToChild = destination !== "TITLE";

  function buildChildDefaults(target: GameChildDestination) {
    const common = {
      name: draft.document.edits.canonical.title.trim() || plan.defaults.name,
      description: plan.defaults.description,
      release: plan.defaults.release,
    };
    if (target === "GAME_VERSION")
      return {
        ...common,
        destination: target,
        kind:
          plan.suggestion?.type === "REMASTER"
            ? ("REMASTER" as const)
            : ("TECHNICAL" as const),
        platforms: plan.defaults.platforms,
        requirements: plan.defaults.requirements,
      };
    if (target === "GAME_EDITION")
      return {
        ...common,
        destination: target,
        platformIds: plan.defaults.platforms.map(
          ({ platformId }) => platformId,
        ),
      };
    return {
      ...common,
      destination: target,
      kind:
        plan.suggestion?.type === "EXPANSION"
          ? ("SMALL_EXPANSION" as const)
          : ("DLC" as const),
    };
  }

  async function submit() {
    setError(null);
    if (switchingToChild && !parentTitleId) {
      setError("Select a parent game before continuing.");
      return;
    }
    if (needsOverride && !canOverride) {
      setError("You do not have permission to override this content type.");
      return;
    }
    if (needsOverride && reason.trim().length < 3) {
      setError("Enter an editorial reason of at least 3 characters.");
      return;
    }
    const classification: GameImportClassification =
      destination === "TITLE"
        ? { destination: "TITLE", kind }
        : {
            ...buildChildDefaults(destination),
            parentTitleId: parentTitleId!,
          };
    await onConfirm({
      classification,
      ...(needsOverride ? { reason: reason.trim() } : {}),
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="content-type-dialog-title"
      className="m-auto max-h-[90dvh] w-[min(38rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
    >
      <div className="space-y-4">
        <div>
          <h2 id="content-type-dialog-title" className="text-lg font-semibold">
            Change content type
          </h2>
          <p className="mt-1 text-xs leading-5 text-foreground-muted">
            Choose how this entry is organized in the catalogue.
          </p>
        </div>
        <fieldset disabled={busy} className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map((option) => {
              const allowed =
                canOverride ||
                plan.suggestion?.choices.includes(option.destination);
              const selected = option.destination === destination;
              return (
                <label
                  key={option.destination}
                  className={`flex min-w-0 gap-2.5 rounded-md border p-3 ${
                    selected
                      ? "border-accent bg-accent/10"
                      : "border-border-subtle bg-surface-2/40"
                  } ${allowed ? "cursor-pointer" : "cursor-not-allowed opacity-55"}`}
                >
                  <input
                    type="radio"
                    name="wizard-content-type"
                    value={option.destination}
                    checked={selected}
                    disabled={!allowed}
                    onChange={() => {
                      setDestination(option.destination);
                      setError(null);
                    }}
                    className="mt-0.5 accent-accent"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {option.title}
                    </span>
                    <span className="mt-0.5 block text-xs leading-4 text-foreground-secondary">
                      {option.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {destination === "TITLE" ? (
            <label className="grid gap-1.5 text-xs text-foreground-secondary">
              Game subtype
              <Select
                aria-label="Game subtype"
                value={kind}
                options={canonicalGameTypeSchema.options
                  .filter((value) => canOverride || value === suggestedKind)
                  .map((value) => ({ value, label: readable(value) }))}
                onValueChange={setKind}
              />
            </label>
          ) : (
            <div className="space-y-3">
              {plan.parent.candidates.length > 0 && (
                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-medium text-foreground-secondary">
                    Parent game
                  </legend>
                  {plan.parent.candidates.map((candidate) => (
                    <label
                      key={candidate.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-sm"
                    >
                      <input
                        type="radio"
                        name="wizard-parent-game"
                        checked={parentTitleId === candidate.id}
                        onChange={() => setParentTitleId(candidate.id)}
                        className="accent-accent"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {candidate.name}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              {canOverride && (
                <GameContentPicker
                  kind="parent"
                  label="Select parent game"
                  ids={manualParent && parentTitleId ? [parentTitleId] : []}
                  single
                  onChange={([id]) => setParentTitleId(id ?? null)}
                />
              )}
              {switchingToChild && (
                <p className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs leading-5 text-foreground-secondary">
                  {dirty
                    ? "Unsaved wizard edits to media, genres, languages, people, and related versions/editions will not carry over into the standalone child editor. Title, description, and release date are preserved."
                    : "Switching to a version, edition, or DLC opens the standalone child editor. Wizard-only fields (media, genres, languages, people, and child selections) are not used."}
                </p>
              )}
            </div>
          )}
          {needsOverride && canOverride && (
            <TextField
              label="Editorial reason"
              value={reason}
              onChange={setReason}
              maxLength={500}
              help="Required when changing from the detected provider classification."
            />
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              (switchingToChild && !parentTitleId) ||
              (needsOverride && (!canOverride || reason.trim().length < 3))
            }
            onClick={() => void submit()}
          >
            {busy && <Spinner className="size-3.5" />}
            Apply change
          </Button>
        </div>
      </div>
    </dialog>
  );
}

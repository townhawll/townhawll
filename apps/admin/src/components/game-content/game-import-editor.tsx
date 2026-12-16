"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRef, useState } from "react";
import { useGameContentLeaveGuard } from "./use-game-content-leave-guard";
import { useRouter } from "next/navigation";
import { Button, Select, Spinner } from "@townhawll/ui";
import type { createEditorialService } from "@townhawll/content/editorial-server";
import {
  canonicalGameTypeSchema,
  type GameChildDestination,
  type GameChildInput,
  type GameChildReference,
} from "@townhawll/content/game-child-contracts";
import { readable } from "../catalogue/catalogue-fields";
import type { Values } from "../catalogue/catalogue-fields";
import { TextField } from "../editorial/fields";
import {
  GameChildFields,
  gameChildForm,
  parseGameChildForm,
} from "./game-child-fields";
import { GameContentPicker } from "./game-content-picker";
import {
  destinationLabels,
  gameChildHref,
  gameContentRequest,
  gameDraftEndpoint,
} from "./game-content-client";

type Plan = Awaited<
  ReturnType<ReturnType<typeof createEditorialService>["gameImportPlan"]>
>;
type Destination = Plan["destination"];
type Kind = (typeof canonicalGameTypeSchema.options)[number];
type Receipt = Pick<
  Plan,
  "id" | "revision" | "status" | "destination" | "parentTitleId"
>;
type Result = GameChildReference & { parentTitleId: string };
const classificationOptions: readonly {
  destination: Destination;
  title: string;
  description: string;
}[] = [
  {
    destination: "TITLE",
    title: "Independent game",
    description:
      "A game or substantial expansion with its own page, ratings and Library tracking.",
  },
  {
    destination: "GAME_VERSION",
    title: "Version or remaster",
    description:
      "A remaster or enhanced technical release of an existing game.",
  },
  {
    destination: "GAME_EDITION",
    title: "Commercial edition",
    description: "A commercial edition such as Deluxe or Ultimate.",
  },
  {
    destination: "GAME_ADD_ON",
    title: "DLC or small expansion",
    description: "Minor DLC, small expansions and bonus content.",
  },
];
const requirementKeys = [
  "platform",
  "tier",
  "os",
  "cpu",
  "gpu",
  "ramMb",
  "storageMb",
  "directX",
  "additionalNotes",
] as const;
function requirementKey(values: Values) {
  return JSON.stringify(requirementKeys.map((key) => values[key] ?? null));
}
function platformKey(values: Values) {
  return JSON.stringify([
    values.platformId ?? null,
    values.release ?? null,
    values.releaseStatus ?? null,
  ]);
}

function defaultContent(
  plan: Plan,
  destination: GameChildDestination,
): GameChildInput {
  const { name, description, release, platforms, requirements } = plan.defaults;
  const common = { name, description, release };
  if (destination === "GAME_VERSION")
    return {
      ...common,
      destination,
      kind:
        plan.suggestion?.type === "REMASTER"
          ? "REMASTER"
          : plan.suggestion?.providerLabel?.toLowerCase().includes("expand")
            ? "ENHANCED"
            : "TECHNICAL",
      platforms,
      requirements,
    };
  if (destination === "GAME_EDITION")
    return {
      ...common,
      destination,
      platformIds: platforms.map(({ platformId }) => platformId),
    };
  return {
    ...common,
    destination,
    kind: plan.suggestion?.type === "EXPANSION" ? "SMALL_EXPANSION" : "DLC",
  };
}

function initialForm(
  plan: Plan,
  destination: GameChildDestination,
  input?: GameChildInput,
) {
  const form = gameChildForm(
    destination,
    input ?? defaultContent(plan, destination),
  );
  if (destination !== "GAME_VERSION") return form;

  const providerPlatforms = new Set(
    plan.defaults.platforms.map((platform) =>
      platformKey({
        platformId: platform.platformId,
        release: platform.release,
        releaseStatus: platform.releaseStatus,
      }),
    ),
  );
  const providerRequirements = new Set(
    plan.defaults.requirements.map((requirement) =>
      requirementKey(requirement),
    ),
  );
  return {
    ...form,
    platforms: form.platforms.map((row) => {
      const platformId =
        typeof row.values.platformId === "string" ? row.values.platformId : "";
      return {
        ...row,
        values: {
          ...row.values,
          ...(plan.platformNames[platformId]
            ? { platformName: plan.platformNames[platformId] }
            : {}),
          importOrigin: providerPlatforms.has(platformKey(row.values))
            ? "PROVIDER"
            : "EDITOR",
        },
      };
    }),
    requirements: form.requirements.map((row) => ({
      ...row,
      values: {
        ...row.values,
        importOrigin:
          plan.steam && providerRequirements.has(requirementKey(row.values))
            ? "PROVIDER"
            : "EDITOR",
      },
    })),
  };
}

export type GameImportPlan = Plan;

export function GameImportEditor({
  plan,
  canOverride,
  backHref,
  forceClassify = false,
}: {
  plan: Plan;
  canOverride: boolean;
  backHref: string;
  forceClassify?: boolean | undefined;
}) {
  const router = useRouter();
  const [receipt, setReceipt] = useState<Receipt>(plan);
  const suggested =
    plan.suggestion?.preferredDestination ??
    plan.suggestion?.choices[0] ??
    "TITLE";
  const [destination, setDestination] = useState<Destination>(
    plan.destination === "TITLE" && !plan.canonicalClassification
      ? suggested
      : plan.destination,
  );
  const needsClassificationDecision = Boolean(
    forceClassify ||
    !plan.suggestion?.supported ||
    plan.suggestion.state !== "CLASSIFIED" ||
    (destination !== "TITLE" && plan.parent.status !== "RESOLVED"),
  );
  const [choosing, setChoosing] = useState(
    plan.destination === "TITLE" && needsClassificationDecision,
  );
  const restoreEditor = useRef<{
    destination: Destination;
    kind: Kind;
    parentTitleId: string | null;
    reason: string;
    form: ReturnType<typeof gameChildForm>;
  } | null>(null);
  const initialKind = canonicalGameTypeSchema.safeParse(
    plan.suggestion?.type === "DLC" ? "EXPANSION" : plan.suggestion?.type,
  );
  const suggestedKind = initialKind.success ? initialKind.data : "MAIN_GAME";
  const [kind, setKind] = useState<Kind>(
    plan.canonicalClassification?.kind ?? suggestedKind,
  );
  const [parentTitleId, setParentTitleId] = useState(
    plan.parentTitleId ??
      (plan.parent.status === "RESOLVED"
        ? (plan.parent.candidates[0]?.id ?? null)
        : null),
  );
  const [reason, setReason] = useState("");
  const initialChild =
    plan.edits?.destination ??
    (destination === "TITLE" ? "GAME_VERSION" : destination);
  const [form, setForm] = useState(() =>
    initialForm(plan, initialChild, plan.edits ?? undefined),
  );
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify({ destination, kind, parentTitleId, form, reason }),
  );
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const state = JSON.stringify({
    destination,
    kind,
    parentTitleId,
    form,
    reason,
  });
  const dirty = state !== baseline;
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

  useGameContentLeaveGuard(dirty || busy);

  function showClassification() {
    restoreEditor.current = {
      destination,
      kind,
      parentTitleId,
      reason,
      form,
    };
    setChoosing(true);
    setError(undefined);
    setNotice(undefined);
  }

  function returnFromClassification() {
    const saved = restoreEditor.current;
    if (saved) {
      const changed =
        destination !== saved.destination ||
        kind !== saved.kind ||
        parentTitleId !== saved.parentTitleId ||
        reason !== saved.reason ||
        JSON.stringify(form) !== JSON.stringify(saved.form);
      if (
        changed &&
        !window.confirm(
          "Discard these classification changes and return to the editor?",
        )
      )
        return;
      setDestination(saved.destination);
      setKind(saved.kind);
      setParentTitleId(saved.parentTitleId);
      setReason(saved.reason);
      setForm(saved.form);
      restoreEditor.current = null;
      setChoosing(false);
      setError(undefined);
      setNotice(undefined);
      return;
    }
    if (dirty && !window.confirm("Leave this classification without saving?"))
      return;
    router.push(backHref);
  }

  function choose(next: Destination) {
    setDestination(next);
    setReason("");
    if (next !== "TITLE" && next !== form.destination) {
      const reset = initialForm(plan, next);
      setForm({
        ...reset,
        values: {
          ...reset.values,
          name: form.values.name,
          description: form.values.description,
          release: form.values.release,
        },
      });
    }
  }

  function invalidForm() {
    const parsed = parseGameChildForm(form);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    setError(
      `Check ${issue?.path.join(" → ") || "the form"}. ${issue?.message ?? ""}`,
    );
    return null;
  }

  async function classify() {
    if (lock.current) return;
    setError(undefined);
    setNotice(undefined);
    const changes = destination === "TITLE" ? null : invalidForm();
    if (destination !== "TITLE" && !changes) return;
    if (destination !== "TITLE" && !parentTitleId) {
      setError("Select a parent game before continuing.");
      return;
    }
    if (needsOverride && !canOverride) {
      setError("A catalogue administrator must resolve this classification.");
      return;
    }
    if (needsOverride && reason.trim().length < 3) {
      setError("Enter an editorial reason of at least 3 characters.");
      return;
    }
    const classification =
      destination === "TITLE"
        ? { destination, kind }
        : changes && parentTitleId
          ? { ...changes, parentTitleId }
          : null;
    if (!classification) {
      setError("Select a valid classification and parent before continuing.");
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const saved = await gameContentRequest<Receipt>(gameDraftEndpoint, {
        action: "classifyGame",
        id: plan.id,
        revision: receipt.revision,
        classification,
        ...(needsOverride && { reason: reason.trim() }),
      });
      if (saved.destination === "TITLE") {
        router.replace(`/content/drafts/${plan.id}`);
        router.refresh();
      } else {
        setReceipt(saved);
        setBaseline(state);
        setChoosing(false);
        restoreEditor.current = null;
        setNotice("Classification saved. Continue with the content editor.");
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The request failed. Your edits are still on this page.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function ensureChildClassified(
    edits: GameChildInput,
  ): Promise<Receipt | null> {
    if (receipt.destination !== "TITLE") return receipt;
    if (!parentTitleId) {
      setError("Select a parent game before saving.");
      return null;
    }
    if (needsOverride && !canOverride) {
      setError("A catalogue administrator must resolve this classification.");
      return null;
    }
    if (needsOverride && reason.trim().length < 3) {
      setError("Enter an editorial reason of at least 3 characters.");
      return null;
    }
    const saved = await gameContentRequest<Receipt>(gameDraftEndpoint, {
      action: "classifyGame",
      id: plan.id,
      revision: receipt.revision,
      classification: { ...edits, parentTitleId },
      ...(needsOverride && { reason: reason.trim() }),
    });
    setReceipt(saved);
    return saved;
  }

  async function saveDraft() {
    if (lock.current) return;
    setError(undefined);
    setNotice(undefined);
    const edits = invalidForm();
    if (!edits) return;
    lock.current = true;
    setBusy(true);
    try {
      const classified = await ensureChildClassified(edits);
      if (!classified) return;
      const saved =
        receipt.destination === "TITLE"
          ? classified
          : await gameContentRequest<Receipt>(gameDraftEndpoint, {
              action: "saveGameChild",
              id: plan.id,
              revision: classified.revision,
              edits,
            });
      setReceipt(saved);
      setBaseline(state);
      setNotice("Draft saved.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The request failed. Your edits are still on this page.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function reviewAndSubmit() {
    if (lock.current) return;
    setError(undefined);
    setNotice(undefined);
    const edits = invalidForm();
    if (!edits) return;
    lock.current = true;
    setBusy(true);
    try {
      const wasUnclassified = receipt.destination === "TITLE";
      let current = await ensureChildClassified(edits);
      if (!current) return;
      if (!wasUnclassified && dirty) {
        current = await gameContentRequest<Receipt>(gameDraftEndpoint, {
          action: "saveGameChild",
          id: plan.id,
          revision: current.revision,
          edits,
        });
        setReceipt(current);
        setBaseline(state);
      } else if (wasUnclassified) {
        setBaseline(state);
      }
      if (current.status !== "READY") {
        current = await gameContentRequest<Receipt>(gameDraftEndpoint, {
          action: "reviewGameChild",
          id: plan.id,
          revision: current.revision,
        });
        setReceipt(current);
      }
      const result = await gameContentRequest<Result>(gameDraftEndpoint, {
        action: "submitGameChild",
        id: plan.id,
        revision: current.revision,
      });
      setNotice("Game content submitted.");
      router.replace(gameChildHref(result.parentTitleId, result));
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The request failed. Your edits are still on this page.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function discardDraft() {
    if (lock.current || !window.confirm("Discard this editorial draft?"))
      return;
    setError(undefined);
    setNotice(undefined);
    lock.current = true;
    setBusy(true);
    try {
      await gameContentRequest<unknown>(gameDraftEndpoint, {
        action:
          receipt.destination === "TITLE" ? "discard" : "discardGameChild",
        id: plan.id,
        revision: receipt.revision,
        confirmed: true,
      });
      router.replace("/content/new");
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The request failed. Your edits are still on this page.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const providerParentIds = new Set(
    plan.parent.candidates.map((candidate) => candidate.id),
  );
  const manualParent = Boolean(
    parentTitleId && !providerParentIds.has(parentTitleId),
  );
  const providerParentConflict = Boolean(
    manualParent && plan.parent.candidates.length > 0,
  );
  const classificationLabel =
    classificationOptions.find(
      ({ destination: value }) => value === destination,
    )?.title ?? destinationLabels[destination];
  const resolvedParentName =
    plan.parent.candidates.find((candidate) => candidate.id === parentTitleId)
      ?.name ?? null;
  const canChangeType =
    canOverride || (plan.suggestion?.choices.length ?? 0) > 1;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="space-y-1">
        <Link
          className="inline-flex items-center gap-1.5 rounded-sm text-xs text-foreground-muted hover:text-foreground"
          href="/content/new"
        >
          <ArrowLeft aria-hidden="true" className="size-3" />
          Import content
        </Link>
        <h1 className="text-2xl font-semibold">{plan.defaults.name}</h1>
        <p className="text-sm text-foreground-secondary">
          {choosing
            ? `Imported game · ${
                plan.suggestion?.providerLabel ??
                readable(plan.suggestion?.type ?? "GAME")
              } · Editorial draft`
            : `${classificationLabel}${resolvedParentName ? ` for ${resolvedParentName}` : ""} · Editorial draft`}
        </p>
      </header>
      <fieldset
        disabled={busy}
        className="min-w-0 space-y-5 rounded-lg border border-border-default bg-surface-1 p-4 sm:p-5"
      >
        {choosing ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">
                Content classification
              </h2>
              <p className="mt-1 text-xs leading-5 text-foreground-muted">
                Choose how this record should appear in the catalogue.
              </p>
            </div>
            {plan.suggestion?.supported ? (
              <>
                <dl className="grid gap-3 rounded-md bg-surface-2 p-3 text-sm sm:grid-cols-3">
                  <div className="min-w-0">
                    <dt className="text-xs text-foreground-muted">
                      Imported record
                    </dt>
                    <dd className="mt-1 break-words font-medium">
                      {plan.defaults.name}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-foreground-muted">
                      Detected game type
                    </dt>
                    <dd className="mt-1 font-medium">
                      {plan.suggestion.providerLabel ??
                        readable(plan.suggestion.type)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-foreground-muted">
                      Recommended content type
                    </dt>
                    <dd className="mt-1 font-medium">
                      {classificationOptions.find(
                        ({ destination: value }) => value === suggested,
                      )?.title ?? destinationLabels[suggested]}
                    </dd>
                  </div>
                </dl>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">
                    Choose content type
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {classificationOptions.map((option) => {
                      const allowed =
                        canOverride ||
                        plan.suggestion?.choices.includes(option.destination);
                      const recommended = option.destination === suggested;
                      const selected = option.destination === destination;
                      return (
                        <label
                          key={option.destination}
                          className={`flex min-w-0 gap-3 rounded-md border p-3 ${
                            selected
                              ? "border-accent bg-accent/10"
                              : "border-border-subtle bg-surface-1"
                          } ${allowed ? "cursor-pointer" : "cursor-not-allowed opacity-55"}`}
                        >
                          <input
                            type="radio"
                            name="game-import-destination"
                            value={option.destination}
                            checked={selected}
                            disabled={!allowed}
                            onChange={() => choose(option.destination)}
                            className="mt-1 accent-accent"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                              {option.title}
                              {recommended && (
                                <span className="text-xs font-normal text-accent">
                                  Recommended
                                </span>
                              )}
                            </span>
                            <span className="mt-1 block text-xs leading-5 text-foreground-secondary">
                              {option.description}
                            </span>
                            {!allowed && (
                              <span className="mt-1 block text-xs text-foreground-muted">
                                Requires catalogue override permission.
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                {destination === "TITLE" ? (
                  (canOverride ||
                    kind !== suggestedKind ||
                    plan.suggestion?.choices.includes("TITLE")) && (
                    <Select
                      aria-label="Game subtype"
                      value={kind}
                      options={canonicalGameTypeSchema.options
                        .filter(
                          (value) => canOverride || value === suggestedKind,
                        )
                        .map((value) => ({ value, label: readable(value) }))}
                      onValueChange={setKind}
                    />
                  )
                ) : (
                  <section className="space-y-3">
                    <div>
                      <h3 className="text-sm font-medium">Parent game</h3>
                      <p className="mt-1 text-xs leading-5 text-foreground-muted">
                        Provider matches come from recorded relationships, not
                        title similarity.
                      </p>
                    </div>
                    {plan.parent.candidates.length > 0 && (
                      <fieldset className="space-y-2">
                        <legend className="text-xs font-medium text-foreground-secondary">
                          Provider-confirmed parent matches
                        </legend>
                        <div className="space-y-1.5">
                          {plan.parent.candidates.map((candidate) => (
                            <label
                              key={candidate.id}
                              className="flex cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-sm"
                            >
                              <input
                                type="radio"
                                name="provider-parent"
                                checked={parentTitleId === candidate.id}
                                onChange={() => {
                                  setParentTitleId(candidate.id);
                                  setReason("");
                                }}
                                className="accent-accent"
                              />
                              <span className="min-w-0 flex-1 break-words">
                                {candidate.name}
                              </span>
                              <span className="text-xs text-foreground-muted">
                                Provider match
                              </span>
                            </label>
                          ))}
                        </div>
                        {plan.parent.status === "AMBIGUOUS" && (
                          <p className="text-xs leading-5 text-foreground-secondary">
                            More than one provider match exists. Selecting one
                            still requires an authorized resolution and reason.
                          </p>
                        )}
                      </fieldset>
                    )}
                    {canOverride && (
                      <GameContentPicker
                        kind="parent"
                        label="Search for a different parent manually"
                        ids={
                          manualParent && parentTitleId ? [parentTitleId] : []
                        }
                        single
                        onChange={([id]) => {
                          setParentTitleId(id ?? null);
                          setReason("");
                          if (id !== parentTitleId)
                            setForm((current) => ({
                              ...current,
                              versionId: null,
                              expansionIds: [],
                              addOnIds: [],
                            }));
                        }}
                      />
                    )}
                    {providerParentConflict && (
                      <p
                        role="alert"
                        className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm leading-5 text-foreground"
                      >
                        The selected manual parent differs from every
                        provider-confirmed match. This is a conflicting
                        assignment; an authorized override and editorial reason
                        are required.
                      </p>
                    )}
                    {plan.parent.status === "MISSING" && !parentTitleId && (
                      <p className="text-sm text-foreground-secondary">
                        No provider-confirmed parent was found. Import the
                        correct base game first, or use an authorized manual
                        selection.
                      </p>
                    )}
                    {!canOverride && plan.parent.status !== "RESOLVED" && (
                      <p
                        role="alert"
                        className="text-sm text-foreground-secondary"
                      >
                        A catalogue administrator must resolve this parent
                        before the draft can continue.
                      </p>
                    )}
                    {manualParent && plan.parent.candidates.length === 0 && (
                      <p className="text-sm text-foreground-secondary">
                        This parent was selected manually and has no
                        provider-confirmed relationship.
                      </p>
                    )}
                  </section>
                )}
                {needsOverride &&
                  (canOverride ? (
                    <TextField
                      label="Editorial reason"
                      value={reason}
                      onChange={setReason}
                      maxLength={500}
                      help="Explain why the selected classification or parent differs from the provider guidance."
                    />
                  ) : (
                    <p className="text-sm text-foreground-secondary">
                      A catalogue administrator must resolve this classification
                      or parent.
                    </p>
                  ))}
              </>
            ) : (
              <p className="text-sm text-foreground-secondary">
                Commercial bundles are unsupported.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
              <Button
                type="button"
                variant="secondary"
                onClick={returnFromClassification}
              >
                Back
              </Button>
              {plan.suggestion?.supported && (
                <Button
                  type="button"
                  disabled={
                    (destination !== "TITLE" && !parentTitleId) ||
                    (needsOverride &&
                      (!canOverride || reason.trim().length < 3))
                  }
                  onClick={() => void classify()}
                >
                  Continue to editor
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                className="ml-auto"
                onClick={() => void discardDraft()}
              >
                Discard draft
              </Button>
              {busy && <Spinner className="size-4" />}
            </div>
          </section>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-medium">{classificationLabel}</h2>
              <p className="mt-1 text-xs text-foreground-muted">
                {resolvedParentName
                  ? `Belongs to ${resolvedParentName} · Submits as draft for review before publishing`
                  : `Editing ${plan.defaults.name}`}
              </p>
            </div>
            {canChangeType && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={showClassification}
              >
                Change type
              </Button>
            )}
          </div>
        )}
        {!choosing && destination !== "TITLE" && plan.suggestion?.supported && (
          <GameChildFields
            form={form}
            parentTitleId={parentTitleId}
            platformNames={plan.platformNames}
            hasSteamRequirements={Boolean(
              plan.steam && plan.defaults.requirements.length,
            )}
            disabled={busy}
            onChange={setForm}
          />
        )}
        {!choosing && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={!dirty && receipt.destination !== "TITLE"}
              onClick={() => void saveDraft()}
            >
              Save draft
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void reviewAndSubmit()}
            >
              {receipt.status === "READY" && !dirty
                ? "Submit to catalogue"
                : "Review and submit"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="ml-auto"
              onClick={() => void discardDraft()}
            >
              Discard draft
            </Button>
            {busy && <Spinner className="size-4" />}
            {dirty && (
              <span className="text-xs text-foreground-secondary">
                Unsaved changes
              </span>
            )}
          </div>
        )}
      </fieldset>
      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

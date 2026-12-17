"use client";
import {
  EMPTY_TAXONOMY,
  taxonomySnapshotSchema,
  type TaxonomySnapshot,
} from "@townhawll/content/taxonomy";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Save,
  ArrowLeft,
  Trash2,
} from "lucide-react";
import { Spinner, cn } from "@townhawll/ui";
import { EditorButton as Button } from "./fields";
import styles from "./editorial.module.css";
import {
  EDITORIAL_STEPS,
  editorialEditsSchema,
  type EditorialDraft,
  type EditorialEdits,
  type EditorialReview,
  type EditorialDocument,
  type WatchProviderOption,
} from "@townhawll/content/editorial-contracts";
import type { DraftGameChild } from "@townhawll/content/game-child-contracts";
import {
  providerIdentityKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import {
  editorialContentChanged,
  editorialIssueStep,
  biographyNeedsPreparation,
  materializeEditorial,
  synchronizeEditorialSlug,
} from "@townhawll/content/editorial";
import { BasicSection } from "./basic-section";
import { MediaSection } from "./media-section";
import { MediaProcessingStatus } from "./media-processing-status";
import { TaxonomySection } from "./taxonomy-section";
import { AvailabilitySection } from "./availability-section";
import { RelationshipsSection } from "./relationships-section";
import { AdditionalSection } from "./additional-section";
import { ReviewSection } from "./review-section";
import {
  GameChildrenSection,
  type DraftGameChildrenData,
} from "./game-children-section";
import { ContentTypeDialog } from "./content-type-dialog";
import type { GameImportPlan } from "../game-content/game-import-editor";
import { ResearchPrompts } from "./research-prompts";
import {
  genreReviewBlockReason,
  reconcileGenreReviewEdits,
} from "./genre-review-edits";
import {
  useEditorialAi,
  type AiDraftReceipt,
  type EditorialAiControls,
  type PendingAiDecision,
} from "./use-editorial-ai";

const stepLabels = [
  "Basics",
  "Media & videos",
  "Classification",
  "Languages & regions",
  "People & links",
  "Additional details",
  "Review",
];
const gameStepLabels = [
  "Basics",
  "Media & Videos",
  "Genres & Ratings",
  "Languages & Platforms",
  "People & Relationships",
  "Additional Details",
  "Versions, Editions & DLC",
  "Review",
] as const;
const gameStepValues = [1, 2, 3, 4, 5, 6, 8, 7] as const;
const pendingLabels = {
  save: "Saving…",
  review: "Checking…",
  submit: "Saving to catalogue…",
  discard: "Discarding…",
  person: "Loading person…",
  biographies: "Preparing biographies…",
  biography: "Saving biography…",
  genre: "Saving genre decision…",
  keyword: "Saving keyword decision…",
  overview: "Saving overview decision…",
  generate: "Requesting AI suggestions…",
  gameChildren: "Loading related content…",
  refreshGameChildren: "Refreshing related content…",
};

function mergeBiographyEdits(
  original: EditorialEdits,
  current: EditorialEdits,
  saved: EditorialEdits,
  identity: ProviderIdentity,
): EditorialEdits {
  const key = providerIdentityKey(identity);
  const matches = (person: { identity: ProviderIdentity }) =>
    providerIdentityKey(person.identity) === key;
  const before = original.changes.people?.find(matches);
  const local = current.changes.people?.find(matches);
  // A text edit made while the decision was saving stays in the working draft.
  if (JSON.stringify(before) !== JSON.stringify(local)) return current;
  const accepted = saved.changes.people?.find(matches);
  if (!accepted) return current;
  return {
    ...current,
    changes: {
      ...current.changes,
      people: [
        ...(current.changes.people ?? []).filter((person) => !matches(person)),
        accepted,
      ],
    },
    clearedBiographies: (current.clearedBiographies ?? []).filter(
      (item) => providerIdentityKey(item) !== key,
    ),
  };
}

type GameChildrenReceipt = DraftGameChildrenData & {
  id: string;
  revision: number;
  status: EditorialDraft["status"];
  selected: DraftGameChild[];
};

type Receipt = Pick<
  EditorialDraft,
  "id" | "revision" | "status" | "currentStep" | "updatedAt"
> & {
  edits: EditorialEdits;
  personDetails?: EditorialDocument["personDetails"];
  biographies?: EditorialDocument["biographies"];
  biographyReviews?: EditorialDocument["biographyReviews"];
};
async function requestContent<T>(endpoint: string, body?: object): Promise<T> {
  const response = await fetch(endpoint, {
    ...(body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    cache: "no-store",
  });
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || !("ok" in result))
    throw new Error(
      "The request could not be completed. Your edits remain on this page.",
    );
  if (!response.ok || !result.ok) {
    const error = new Error(
      "error" in result && typeof result.error === "string"
        ? result.error
        : "Please try again.",
    );
    if ("code" in result) Object.assign(error, { code: result.code });
    throw error;
  }
  if (!("data" in result)) throw new Error("Incomplete response.");
  return result.data as T;
}
function mutate<T>(body: object) {
  return requestContent<T>("/api/content/drafts", body);
}

export function EditorialWizard({
  initial,
  canPublish = false,
  canOverride = false,
  gameImportPlan,
  initialTaxonomy = EMPTY_TAXONOMY,
  watchProviderOptions = [],
}: Readonly<{
  initial: EditorialDraft;
  canPublish?: boolean;
  canOverride?: boolean;
  gameImportPlan?: GameImportPlan | undefined;
  initialTaxonomy?: TaxonomySnapshot;
  watchProviderOptions?: readonly WatchProviderOption[];
}>) {
  const [taxonomy, setTaxonomy] = useState(initialTaxonomy);
  async function refreshTaxonomy() {
    try {
      const response = await fetch("/api/content/taxonomy?view=vocabulary", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error();
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("data" in result))
        throw new Error();
      const snapshot = taxonomySnapshotSchema.parse(result.data);
      setTaxonomy(snapshot);
      setReview(null);
    } catch {
      setError(
        "Taxonomy could not be refreshed. Saved selections are unchanged. Try again.",
      );
    }
  }
  const router = useRouter(),
    [draft, setDraft] = useState(initial),
    [edits, setEdits] = useState(initial.document.edits),
    [step, setStep] = useState(initial.currentStep),
    [pending, setPending] = useState(false),
    [editingDuringRequest, setEditingDuringRequest] = useState(false),
    [pendingDecision, setPendingDecision] = useState<PendingAiDecision>(),
    [savingBiography, setSavingBiography] = useState<string | null>(null),
    [pendingAction, setPendingAction] = useState<
      keyof typeof pendingLabels | null
    >(null),
    [error, setError] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [notice, setNotice] = useState<string | null>(null),
    [review, setReview] = useState<EditorialReview | null>(null),
    [gameChildrenData, setGameChildrenData] = useState<DraftGameChildrenData>(),
    [gameChildrenLoading, setGameChildrenLoading] = useState(false),
    [gameChildrenRefreshing, setGameChildrenRefreshing] = useState(false),
    [gameChildrenError, setGameChildrenError] = useState<string>(),
    [gameChildrenLocalDirty, setGameChildrenLocalDirty] = useState(false),
    [invalid, setInvalid] = useState<{ path: string; message: string }[]>([]),
    discardDialog = useRef<HTMLDialogElement>(null),
    leaveDialog = useRef<HTMLDialogElement>(null),
    contentTypeDialog = useRef<HTMLDialogElement>(null),
    requestInFlight = useRef(false),
    [leaveUrl, setLeaveUrl] = useState<string | null>(null),
    allowLeave = useRef(false),
    heading = useRef<HTMLHeadingElement>(null);
  const contentDirty = useMemo(
    () => editorialContentChanged(draft.document.edits, edits),
    [draft.document.edits, edits],
  );
  const editingLocked =
    pending && savingBiography === null && !editingDuringRequest;
  const genreBlockReason = useMemo(
    () => genreReviewBlockReason(draft.document.edits, edits),
    [draft.document.edits, edits],
  );
  const editsChanged = useMemo(
    () => JSON.stringify(edits) !== JSON.stringify(draft.document.edits),
    [draft.document.edits, edits],
  );
  const dirty =
    editsChanged || step !== draft.currentStep || gameChildrenLocalDirty;
  const document = useMemo(
    () => ({ ...draft.document, edits }),
    [draft.document, edits],
  );
  const candidate = useMemo(() => materializeEditorial(document), [document]);
  function beginRequest() {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    setPending(true);
    return true;
  }
  function finishRequest() {
    requestInFlight.current = false;
    setEditingDuringRequest(false);
    setPending(false);
  }
  function appliedDecision(
    receipt: AiDraftReceipt,
    baseline = draft.document.edits,
  ) {
    setDraft((old) => ({
      ...old,
      ...receipt,
      document: { ...old.document, edits: receipt.edits },
    }));
    setEdits((current) =>
      reconcileGenreReviewEdits(baseline, current, receipt.edits),
    );
    setReview(null);
  }
  const ai = useEditorialAi(draft.id, draft.revision, appliedDecision);
  const franchiseAi = useEditorialAi(
    draft.id,
    draft.revision,
    appliedDecision,
    "FRANCHISE_DISCOVERY",
  );
  const keywordAi = useEditorialAi(
    draft.id,
    draft.revision,
    appliedDecision,
    "KEYWORDS",
  );
  useEffect(() => {
    if (!dirty && !pending) return;
    function unload(event: BeforeUnloadEvent) {
      if (pending || !allowLeave.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    function click(event: MouseEvent) {
      if (
        (!pending && allowLeave.current) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        link.href === location.href ||
        link.getAttribute("href")?.startsWith("#")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setLeaveUrl(link.href);
      leaveDialog.current?.showModal();
    }
    window.addEventListener("beforeunload", unload);
    function traverse(event: NavigateEvent) {
      if (
        event.navigationType !== "traverse" ||
        !event.cancelable ||
        (!pending && allowLeave.current)
      )
        return;
      event.preventDefault();
      setLeaveUrl(event.destination.url);
      leaveDialog.current?.showModal();
    }
    window.navigation?.addEventListener("navigate", traverse);
    window.document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.navigation?.removeEventListener("navigate", traverse);
      window.document.removeEventListener("click", click, true);
    };
  }, [dirty, pending]);
  function change(next: EditorialEdits) {
    setEdits(synchronizeEditorialSlug(draft.document, next));
    setNotice(null);
    // Keep the current duplicate evidence visible while its resolution is typed.
    // Any edit invalidates readiness; the next validation refreshes all evidence.
    setReview((previous) => (previous ? { ...previous, ready: false } : null));
    allowLeave.current = false;
  }
  function navigate(value: number) {
    allowLeave.current = false;
    setStep(value);
    setEdits((previous) => ({
      ...previous,
      visitedSteps: [...new Set([...previous.visitedSteps, value])],
    }));
    heading.current?.focus();
  }
  function next() {
    const steps =
      candidate.title.type === "GAME" ? gameStepValues : [1, 2, 3, 4, 5, 6, 7];
    const index = steps.indexOf(step as never);
    const nextStep = steps[index + 1];
    if (nextStep === undefined) return;
    allowLeave.current = false;
    setEdits((previous) => ({
      ...previous,
      completedSteps: [...new Set([...previous.completedSteps, step])],
      visitedSteps: [...new Set([...previous.visitedSteps, nextStep])],
    }));
    setStep(nextStep);
    heading.current?.focus();
  }
  function failure(cause: unknown) {
    setError(
      cause instanceof Error
        ? cause.message
        : "The request failed. Your edits remain on this page.",
    );
    if (
      cause &&
      typeof cause === "object" &&
      "code" in cause &&
      cause.code === "CONFLICT"
    )
      setConflict(true);
  }
  const gameChildrenLoadStarted = useRef(false);
  const gameChildrenInitialRefreshStarted = useRef(false);
  function applyGameChildrenResponse(response: GameChildrenReceipt) {
    setGameChildrenData(response);
    setGameChildrenError(undefined);
    setDraft((current) => ({
      ...current,
      revision: response.revision,
      status: response.status,
      document: {
        ...current.document,
        relatedGameCandidates: [
          ...response.candidates,
          ...(response.reviewCandidates ?? []),
        ],
        ...(response.needsReview
          ? { relatedGameReview: response.needsReview }
          : {}),
      },
    }));
  }
  useEffect(() => {
    if (
      candidate.title.type !== "GAME" ||
      step !== 8 ||
      draft.importedTitle ||
      gameChildrenLoadStarted.current ||
      pending ||
      requestInFlight.current
    )
      return;
    gameChildrenLoadStarted.current = true;
    requestInFlight.current = true;
    setPending(true);
    setPendingAction("gameChildren");
    setEditingDuringRequest(true);
    setGameChildrenLoading(true);
    void (async () => {
      try {
        const saved = await mutate<GameChildrenReceipt>({
          action: "draftGameChildren",
          id: draft.id,
        });
        if (saved.id !== draft.id || saved.revision !== draft.revision) {
          setConflict(true);
          throw new Error(
            "The draft changed in another tab. Reload before saving.",
          );
        }
        applyGameChildrenResponse(saved);
      } catch (cause) {
        setGameChildrenError(
          cause instanceof Error
            ? cause.message
            : "Related game content could not be loaded.",
        );
        if (
          cause &&
          typeof cause === "object" &&
          "code" in cause &&
          cause.code === "CONFLICT"
        )
          failure(cause);
      } finally {
        requestInFlight.current = false;
        setEditingDuringRequest(false);
        setPending(false);
        setPendingAction(null);
        setGameChildrenLoading(false);
      }
    })();
  }, [
    candidate.title.type,
    draft.id,
    draft.importedTitle,
    draft.revision,
    pending,
    step,
  ]);
  useEffect(() => {
    if (
      candidate.title.type !== "GAME" ||
      draft.importedTitle ||
      step !== 8 ||
      !gameChildrenData ||
      gameChildrenInitialRefreshStarted.current ||
      draft.document.relatedGameCandidates !== undefined ||
      draft.document.relatedGameReview !== undefined ||
      requestInFlight.current
    )
      return;
    gameChildrenInitialRefreshStarted.current = true;
    void refreshGameChildrenRef.current();
  }, [
    candidate.title.type,
    draft.document.relatedGameCandidates,
    draft.document.relatedGameReview,
    draft.importedTitle,
    gameChildrenData,
    step,
  ]);
  const refreshGameChildrenRef = useRef(refreshGameChildren);
  refreshGameChildrenRef.current = refreshGameChildren;
  async function refreshGameChildren() {
    if (conflict || !beginRequest()) return;
    setEditingDuringRequest(true);
    setPendingAction("refreshGameChildren");
    setGameChildrenRefreshing(true);
    setGameChildrenError(undefined);
    try {
      const refreshed = await mutate<GameChildrenReceipt>({
        action: "refreshDraftGameChildren",
        id: draft.id,
        revision: draft.revision,
      });
      if (
        refreshed.id !== draft.id ||
        refreshed.revision !== draft.revision + 1
      ) {
        setConflict(true);
        throw new Error(
          "The server returned an unexpected draft revision. Reload before saving.",
        );
      }
      applyGameChildrenResponse(refreshed);
      setNotice("Related game content refreshed.");
    } catch (cause) {
      setGameChildrenError(
        cause instanceof Error
          ? cause.message
          : "Related game content could not be refreshed.",
      );
      failure(cause);
    } finally {
      finishRequest();
      setPendingAction(null);
      setGameChildrenRefreshing(false);
    }
  }
  async function runBiography(
    action: "biographies" | "biography",
    values: {
      identity?: ProviderIdentity;
      decision?: "ACCEPTED" | "REJECTED";
    } = {},
    nextEdits?: EditorialEdits,
  ) {
    if (conflict || !beginRequest()) return;
    setPendingAction(action);
    setError(null);
    try {
      const saved =
        nextEdits || contentDirty || gameChildrenLocalDirty
          ? await save(nextEdits)
          : draft;
      if (!saved) return;
      const baseline = "document" in saved ? saved.document.edits : saved.edits;
      const reviewedIdentity =
        action === "biography" ? values.identity : undefined;
      if (reviewedIdentity)
        setSavingBiography(providerIdentityKey(reviewedIdentity));
      const receipt = await mutate<Receipt>({
        action,
        id: draft.id,
        revision: saved.revision,
        ...values,
      });
      setDraft((old) => ({
        ...old,
        ...receipt,
        document: {
          ...old.document,
          edits: receipt.edits,
          ...(receipt.personDetails
            ? { personDetails: receipt.personDetails }
            : {}),
          ...(receipt.biographies ? { biographies: receipt.biographies } : {}),
          ...(receipt.biographyReviews
            ? { biographyReviews: receipt.biographyReviews }
            : {}),
        },
      }));
      setEdits((current) =>
        reviewedIdentity
          ? values.decision === "ACCEPTED"
            ? mergeBiographyEdits(
                baseline,
                current,
                receipt.edits,
                reviewedIdentity,
              )
            : current
          : receipt.edits,
      );
      setReview(null);
      setNotice(
        action === "biographies"
          ? "Featured biographies prepared."
          : "Biography decision saved.",
      );
    } catch (cause) {
      failure(cause);
    } finally {
      finishRequest();
      setPendingAction(null);
      setSavingBiography(null);
    }
  }
  async function save(nextEdits = edits): Promise<Receipt | null> {
    if (gameChildrenLocalDirty) {
      setError(
        "Finish or correct the current game content fields before saving the draft.",
      );
      return null;
    }
    const parsed = editorialEditsSchema.safeParse(nextEdits);
    if (!parsed.success) {
      setInvalid(
        parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      );
      setError(
        "Correct the invalid field values before saving. Optional fields can be cleared.",
      );
      return null;
    }
    const receipt = await mutate<Receipt>({
      action: "save",
      id: draft.id,
      revision: draft.revision,
      currentStep: step,
      edits: parsed.data,
    });
    setDraft((old) => ({
      ...old,
      ...receipt,
      document: {
        ...old.document,
        edits: receipt.edits,
        ...(receipt.biographies ? { biographies: receipt.biographies } : {}),
        ...(receipt.biographyReviews
          ? { biographyReviews: receipt.biographyReviews }
          : {}),
        ...(receipt.personDetails
          ? { personDetails: receipt.personDetails }
          : {}),
      },
    }));
    setEdits(receipt.edits);
    setInvalid([]);
    setReview(null);
    setNotice("Draft saved.");
    return receipt;
  }
  async function perform(action: "save" | "review") {
    if (!beginRequest()) return;
    setPendingAction(action);
    setError(null);
    try {
      const saved =
        action === "save" || dirty ? await save() : { ...draft, edits };
      if (!saved) return;
      if (action === "review") {
        const result = await mutate<{
          draft: Receipt;
          review: EditorialReview;
        }>({ action: "review", id: draft.id, revision: saved.revision });
        setDraft((old) => ({
          ...old,
          ...result.draft,
          document: {
            ...old.document,
            edits: result.draft.edits,
            ...(result.draft.biographies
              ? { biographies: result.draft.biographies }
              : {}),
            ...(result.draft.biographyReviews
              ? { biographyReviews: result.draft.biographyReviews }
              : {}),
            ...(result.draft.personDetails
              ? { personDetails: result.draft.personDetails }
              : {}),
          },
        }));
        setEdits(result.draft.edits);
        setReview(result.review);
        setStep(7);
        setNotice(
          result.review.ready
            ? "Draft validated."
            : "Draft saved. Resolve the issues below.",
        );
      } else setNotice("Draft saved.");
    } catch (cause) {
      failure(cause);
    } finally {
      finishRequest();
      setPendingAction(null);
    }
  }
  async function generateProposal(target: typeof ai) {
    if (conflict || !beginRequest()) return false;
    setPendingAction("generate");
    setError(null);
    try {
      const saved = dirty ? await save() : draft;
      if (!saved) return false;
      const baseline = "document" in saved ? saved.document.edits : saved.edits;
      setEditingDuringRequest(true);
      return await target.generate(saved.revision, (receipt) =>
        appliedDecision(receipt, baseline),
      );
    } catch (cause) {
      failure(cause);
      return false;
    } finally {
      finishRequest();
      setPendingAction(null);
    }
  }
  async function submitToCatalogue() {
    if (conflict || dirty || draft.status !== "READY" || !beginRequest())
      return;
    setPendingAction("submit");
    setError(null);
    try {
      const importedTitle = await mutate<
        NonNullable<EditorialDraft["importedTitle"]>
      >({
        action: "submit",
        id: draft.id,
        revision: draft.revision,
      });
      allowLeave.current = true;
      setDraft((old) => ({ ...old, importedTitle }));
    } catch (cause) {
      if (
        cause &&
        typeof cause === "object" &&
        "code" in cause &&
        cause.code === "NOT_READY"
      )
        setDraft((old) => ({ ...old, status: "WORKING" }));
      failure(cause);
    } finally {
      finishRequest();
      setPendingAction(null);
    }
  }
  async function decideProposal(
    target: typeof ai,
    ...[field, decision, genreId, replaceOverview]: Parameters<
      EditorialAiControls["onDecide"]
    >
  ) {
    const genre = field === "genre";
    if (conflict || (genre && genreBlockReason) || !beginRequest()) return;
    setPendingAction(field);
    setPendingDecision({ field, id: genreId, decision });
    try {
      const saved = !genre && contentDirty ? await save() : draft;
      if (!saved) return;
      const baseline = "document" in saved ? saved.document.edits : saved.edits;
      setEditingDuringRequest(true);
      await target.decide(
        saved.revision,
        field,
        decision,
        genreId,
        replaceOverview,
        (receipt) => appliedDecision(receipt, baseline),
      );
    } catch (cause) {
      failure(cause);
    } finally {
      finishRequest();
      setPendingAction(null);
      setPendingDecision(undefined);
    }
  }
  const section = {
    draftId: draft.id,
    franchiseAi: {
      state: franchiseAi.state,
      pending: franchiseAi.pending,
      disabled: pending || conflict,
      error: franchiseAi.error,
      retryStatus: franchiseAi.retryStatus,
      generate: () => generateProposal(franchiseAi),
    },
    enrichment: {
      onRetry: ai.retryStatus,
      state: ai.state,
      pending: ai.pending || pending,
      generating: ai.pending && pendingAction === "generate",
      pendingDecision:
        pendingDecision?.field === "keyword" ? undefined : pendingDecision,
      dirty: contentDirty,
      genreBlockReason,
      error: ai.error,
      onGenerate: async () => {
        await generateProposal(ai);
      },
      onDecide: (...args: Parameters<EditorialAiControls["onDecide"]>) =>
        decideProposal(ai, ...args),
    },
    keywordEnrichment: {
      onRetry: keywordAi.retryStatus,
      state: keywordAi.state,
      pending: keywordAi.pending || pending,
      generating: keywordAi.pending && pendingAction === "generate",
      pendingDecision:
        pendingDecision?.field === "keyword" ? pendingDecision : undefined,
      dirty: contentDirty,
      error: keywordAi.error,
      onGenerate: async () => {
        await generateProposal(keywordAi);
      },
      onDecide: (...args: Parameters<EditorialAiControls["onDecide"]>) =>
        decideProposal(keywordAi, ...args),
    },
    taxonomy,
    document,
    candidate,
    edits,
    onChange: change,
    onAddFeatured: (
      next: EditorialEdits,
      identity: EditorialDocument["source"]["people"][number]["identity"],
    ) => {
      const nextEdits = synchronizeEditorialSlug(draft.document, next);
      change(nextEdits);
      if (biographyNeedsPreparation(document, identity))
        void runBiography("biographies", { identity }, nextEdits);
    },
    onPrepareBiographies: () => runBiography("biographies"),
    biographiesPreparing: pendingAction === "biographies",
    contributorRequestsDisabled: pending || conflict,
    ...(savingBiography ? { savingBiography } : {}),
    ...(!pending && {
      onReviewBiography: (
        identity: EditorialDocument["source"]["people"][number]["identity"],
        decision: "ACCEPTED" | "REJECTED",
      ) =>
        runBiography("biography", {
          identity,
          decision,
        }),
    }),
    onLoadPerson: async (
      identity: EditorialDocument["source"]["people"][number]["identity"],
    ) => {
      if (conflict || !beginRequest()) return;
      setPendingAction("person");
      setError(null);
      try {
        const saved = dirty ? await save() : draft;
        if (!saved) return;
        const receipt = await mutate<Receipt>({
          action: "person",
          id: draft.id,
          revision: saved.revision,
          identity,
        });
        setDraft((old) => ({
          ...old,
          ...receipt,
          document: {
            ...old.document,
            edits: receipt.edits,
            ...(receipt.biographies
              ? { biographies: receipt.biographies }
              : {}),
            ...(receipt.biographyReviews
              ? { biographyReviews: receipt.biographyReviews }
              : {}),
            ...(receipt.personDetails
              ? { personDetails: receipt.personDetails }
              : {}),
          },
        }));
        setEdits(receipt.edits);
        setReview(null);
        setNotice("Person details saved with this draft.");
      } catch (cause) {
        failure(cause);
      } finally {
        finishRequest();
        setPendingAction(null);
      }
    },
    issuePaths: [
      ...invalid.map((issue) => issue.path),
      ...(review?.errors.map((issue) => issue.path) ?? []),
    ],
  };
  async function discardDraft() {
    if (!beginRequest()) return;
    setPendingAction("discard");
    try {
      await mutate({
        action: "discard",
        id: draft.id,
        revision: draft.revision,
        confirmed: true,
      });
      allowLeave.current = true;
      router.push("/content/new");
      router.refresh();
    } catch (cause) {
      failure(cause);
      discardDialog.current?.close();
    } finally {
      finishRequest();
      setPendingAction(null);
    }
  }
  const problems = new Set([
    ...invalid.map((i) => editorialIssueStep(i.path)),
    ...(review?.errors.map((i) => editorialIssueStep(i.path)) ?? []),
  ]);
  const importedTitle = draft.importedTitle;
  const isGame = candidate.title.type === "GAME";
  const visibleStepLabels = isGame ? gameStepLabels : stepLabels;
  const stepValues: readonly number[] = isGame
    ? gameStepValues
    : [1, 2, 3, 4, 5, 6, 7];
  const stepIndex = stepValues.indexOf(step);
  const finalStep = stepValues[stepValues.length - 1];
  if (importedTitle) {
    async function publishTitle(
      title: NonNullable<EditorialDraft["importedTitle"]>,
    ) {
      const endpoint = `/api/content/catalogue/${encodeURIComponent(title.id)}`;
      const saved = await requestContent<{
        revision: string;
        publicationStatus: string;
      }>(endpoint);
      if (saved.publicationStatus !== "PUBLISHED") {
        await requestContent(endpoint, {
          action: "publish",
          revision: saved.revision,
          confirmed: true,
        });
      }
      setDraft((current) => ({
        ...current,
        importedTitle: { ...title, published: true },
      }));
    }

    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
        <h1 className="text-xl font-semibold">{importedTitle.title}</h1>
        <p role="status">
          {importedTitle.published
            ? "Published to the public catalogue."
            : "Saved to the catalogue as an unpublished draft."}
        </p>
        <p className="text-sm text-foreground-muted">
          Catalogue slug <code>{importedTitle.slug}</code>
        </p>
        <MediaProcessingStatus
          draftId={draft.id}
          request={mutate}
          onPublish={
            canPublish && !importedTitle.published
              ? () => publishTitle(importedTitle)
              : undefined
          }
        />
        <Button
          variant="secondary"
          onClick={() => {
            router.push("/content/new");
            router.refresh();
          }}
        >
          Back to Import Content
        </Button>
      </div>
    );
  }
  return (
    <div className={cn(styles.editor, "mx-auto w-full max-w-[78rem]")}>
      <header className="mb-6 border-b border-border-subtle pb-5">
        <Link
          className="inline-flex items-center gap-1.5 rounded-sm text-xs text-foreground-muted hover:text-foreground"
          href="/content/new"
        >
          <ArrowLeft className="size-3" aria-hidden="true" /> Import content
        </Link>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1
              ref={heading}
              tabIndex={-1}
              className="wrap-break-word text-xl font-semibold tracking-tight focus:outline-none"
            >
              {edits.canonical.title || "Untitled draft"}
            </h1>
            <p className="mt-1 text-xs text-foreground-muted">
              {candidate.title.type === "GAME"
                ? "Game"
                : candidate.title.type === "SERIES"
                  ? "Series"
                  : "Movie"}{" "}
              draft <span className="mx-1">·</span>{" "}
              {candidate.title.identity.provider}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
            <ResearchPrompts
              context={{
                document,
                candidate,
                taxonomy,
                watchProviders: watchProviderOptions,
              }}
            />
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => discardDialog.current?.showModal()}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Discard
            </Button>
          </div>
        </div>
      </header>
      <div className="grid min-w-0 gap-5 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-7">
        <nav
          aria-label="Editorial review steps"
          className="self-start lg:sticky lg:top-20 lg:border-r lg:border-border-subtle lg:pr-5"
        >
          <ol className="grid grid-cols-2 gap-0.5 sm:grid-cols-3 lg:grid-cols-1">
            {visibleStepLabels.map((label, index) => {
              const number = stepValues[index]!,
                problem = problems.has(number),
                done =
                  (edits.completedSteps.includes(number) ||
                    (number === 7 && draft.status === "READY" && !dirty)) &&
                  !problem;
              return (
                <li key={label}>
                  <button
                    type="button"
                    disabled={editingLocked}
                    onClick={() => navigate(number)}
                    aria-current={step === number ? "step" : undefined}
                    aria-label={`${index + 1}. ${isGame ? label : (EDITORIAL_STEPS[number - 1] ?? label)}`}
                    className={cn(
                      "flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-left text-[13px] leading-4 transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 max-sm:min-h-10",
                      step === number
                        ? "bg-surface-2 font-medium text-foreground"
                        : "text-foreground-secondary",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center text-[11px] tabular-nums",
                        problem
                          ? "text-warning"
                          : done
                            ? "text-success"
                            : step === number
                              ? "text-accent-hover"
                              : "text-foreground-muted",
                      )}
                    >
                      {problem ? (
                        <AlertCircle
                          aria-label="Validation issue"
                          className="size-3.5"
                        />
                      ) : done ? (
                        <Check aria-label="Reviewed" className="size-3.5" />
                      ) : (
                        String(index + 1).padStart(2, "0")
                      )}
                    </span>
                    {label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="min-w-0">
          <span role="status" className="sr-only">
            {notice}
          </span>
          {error && (
            <div
              className="mb-5 rounded-md border border-border-default bg-surface-2 p-3"
              role="alert"
            >
              <p
                className={`text-sm ${error ? "text-danger" : "text-foreground-secondary"}`}
              >
                {error}
              </p>
              {conflict && (
                <Button
                  className="mt-3"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setLeaveUrl("RELOAD");
                    leaveDialog.current?.showModal();
                  }}
                >
                  Reload Saved Version
                </Button>
              )}
            </div>
          )}
          {invalid.length > 0 && (
            <ul className="mb-5 space-y-2 text-xs text-danger">
              {invalid.map((issue, index) => (
                <li key={index}>
                  {issue.path}: {issue.message}{" "}
                  <button
                    className="cursor-pointer underline"
                    type="button"
                    onClick={() => navigate(editorialIssueStep(issue.path))}
                  >
                    Go to section
                  </button>
                </li>
              ))}
            </ul>
          )}
          <fieldset disabled={editingLocked || conflict} className="min-w-0">
            {isGame && (
              <div hidden={step !== 8}>
                <GameChildrenSection
                  selected={edits.gameChildren ?? []}
                  data={gameChildrenData}
                  loading={gameChildrenLoading}
                  refreshing={gameChildrenRefreshing}
                  error={gameChildrenError}
                  canOverride={canOverride}
                  disabled={editingLocked || conflict}
                  refreshDisabled={pending || conflict}
                  onRefresh={() => void refreshGameChildren()}
                  onChange={(gameChildren) =>
                    change({ ...edits, gameChildren })
                  }
                  onLocalDirtyChange={setGameChildrenLocalDirty}
                />
              </div>
            )}
            {step === 1 ? (
              <BasicSection
                {...section}
                {...(isGame &&
                !draft.importedTitle &&
                gameImportPlan &&
                !gameImportPlan.importedTitleId &&
                gameImportPlan.status !== "DISCARDED" &&
                gameImportPlan.suggestion?.supported &&
                (canOverride ||
                  (gameImportPlan.suggestion?.choices.length ?? 0) > 1)
                  ? {
                      onChangeContentType: () =>
                        contentTypeDialog.current?.showModal(),
                    }
                  : {})}
              />
            ) : step === 2 ? (
              <MediaSection {...section} />
            ) : step === 3 ? (
              <div className="space-y-3">
                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    onClick={() => {
                      void refreshTaxonomy();
                    }}
                  >
                    Refresh taxonomy
                  </Button>
                </div>
                <TaxonomySection {...section} />
              </div>
            ) : step === 4 ? (
              <AvailabilitySection
                {...section}
                watchProviderOptions={watchProviderOptions}
              />
            ) : step === 5 ? (
              <RelationshipsSection {...section} />
            ) : step === 6 ? (
              <AdditionalSection {...section} />
            ) : step === 8 ? null : (
              <ReviewSection
                {...section}
                review={review}
                onStep={navigate}
                watchProviderOptions={watchProviderOptions}
                gameChildrenData={gameChildrenData}
              />
            )}
          </fieldset>
          <footer className="sticky bottom-0 z-10 mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-background py-3">
            <div className="flex items-center gap-3">
              <Button
                disabled={pending || conflict}
                variant="secondary"
                onClick={() => void perform("save")}
              >
                {pendingAction === "save" ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Save aria-hidden="true" className="size-3.5" />
                )}
                Save draft
              </Button>
              <span
                className="text-[11px] text-foreground-muted"
                aria-live="polite"
              >
                {pending
                  ? pendingLabels[pendingAction ?? "save"]
                  : dirty
                    ? "Unsaved changes"
                    : notice === "Draft saved."
                      ? "Saved just now"
                      : draft.status === "READY"
                        ? "Validated"
                        : "Saved"}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={stepIndex <= 0 || editingLocked}
                onClick={() => navigate(stepValues[stepIndex - 1]!)}
              >
                <ChevronLeft aria-hidden="true" className="size-4" />
                Back
              </Button>
              {step !== finalStep ? (
                <Button disabled={editingLocked} onClick={next}>
                  Continue
                  <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
              ) : (
                <Button
                  disabled={pending || conflict}
                  onClick={() => {
                    if (draft.status === "READY" && !dirty)
                      void submitToCatalogue();
                    else void perform("review");
                  }}
                >
                  {pending && <Spinner className="size-3.5" />}
                  {pendingAction === "submit"
                    ? "Saving to catalogue…"
                    : draft.status === "READY" && !dirty
                      ? "Save to catalogue"
                      : "Check draft"}
                </Button>
              )}
            </div>
          </footer>
        </div>
      </div>
      <dialog
        ref={discardDialog}
        aria-labelledby="discard-title"
        className="m-auto w-[min(28rem,94vw)] rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
      >
        <h2 id="discard-title" className="text-lg font-semibold">
          Discard this draft?
        </h2>
        <p className="mt-2 text-sm leading-6 text-foreground-secondary">
          This removes the working draft and its saved edits. Catalogue titles
          are unaffected.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => discardDialog.current?.close()}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => void discardDraft()}
          >
            Discard Draft
          </Button>
        </div>
      </dialog>
      <dialog
        ref={leaveDialog}
        aria-labelledby="leave-title"
        className="m-auto w-[min(28rem,94vw)] rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
      >
        <h2 id="leave-title" className="text-lg font-semibold">
          {pending
            ? "Draft request in progress"
            : dirty
              ? "Leave unsaved changes?"
              : "Leave this draft?"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-foreground-secondary">
          {pending
            ? "Wait for the current request to finish before leaving."
            : dirty
              ? "Your last saved draft is safe. Changes since the last save will be lost."
              : "Your changes are saved."}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => leaveDialog.current?.close()}
          >
            Keep Editing
          </Button>
          <Button
            disabled={pending}
            onClick={() => {
              allowLeave.current = true;
              leaveDialog.current?.close();
              if (leaveUrl === "RELOAD") location.reload();
              else if (leaveUrl) router.push(leaveUrl);
            }}
          >
            {dirty ? "Leave Without Saving" : "Leave Draft"}
          </Button>
        </div>
      </dialog>
      {isGame &&
        !draft.importedTitle &&
        gameImportPlan &&
        !gameImportPlan.importedTitleId &&
        gameImportPlan.status !== "DISCARDED" &&
        gameImportPlan.suggestion?.supported && (
          <ContentTypeDialog
            dialogRef={contentTypeDialog}
            plan={gameImportPlan}
            draft={draft}
            canOverride={canOverride}
            dirty={dirty}
            busy={pending}
            onClose={() => contentTypeDialog.current?.close()}
            onConfirm={async ({ classification, reason }) => {
              if (conflict || !beginRequest()) return;
              setPendingAction("save");
              setError(null);
              try {
                const saved = await mutate<{
                  id: string;
                  revision: number;
                  status: EditorialDraft["status"];
                  destination: GameImportPlan["destination"];
                }>({
                  action: "classifyGame",
                  id: draft.id,
                  revision: draft.revision,
                  classification,
                  ...(reason ? { reason } : {}),
                });
                contentTypeDialog.current?.close();
                if (
                  saved.destination === "TITLE" &&
                  classification.destination === "TITLE"
                ) {
                  setDraft((old) => ({
                    ...old,
                    revision: saved.revision,
                    status: saved.status,
                    document: {
                      ...old.document,
                      gameClassification: classification,
                      edits: {
                        ...old.document.edits,
                        changes: {
                          ...old.document.edits.changes,
                          gameMetadata: {
                            ...old.document.edits.changes.gameMetadata,
                            gameType: classification.kind,
                          },
                        },
                      },
                    },
                  }));
                  setEdits((current) => ({
                    ...current,
                    changes: {
                      ...current.changes,
                      gameMetadata: {
                        ...current.changes.gameMetadata,
                        gameType: classification.kind,
                      },
                    },
                  }));
                  setNotice("Content type updated.");
                } else {
                  allowLeave.current = true;
                  router.replace(`/content/drafts/${draft.id}`);
                  router.refresh();
                }
              } catch (cause) {
                failure(cause);
              } finally {
                finishRequest();
                setPendingAction(null);
              }
            }}
          />
        )}
    </div>
  );
}

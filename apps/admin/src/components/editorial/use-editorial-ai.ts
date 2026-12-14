"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  EditorialAiState,
  EditorialAiRequest,
  EditorialTask,
} from "@townhawll/ai/title-proposal";
import type {
  EditorialDraft,
  EditorialEdits,
} from "@townhawll/content/editorial-contracts";

export type AiDraftReceipt = Pick<
  EditorialDraft,
  "id" | "revision" | "status" | "currentStep" | "updatedAt"
> & { edits: EditorialEdits };
export interface EditorialAiControls {
  state: EditorialAiState | null;
  pending: boolean;
  dirty: boolean;
  genreBlockReason?: string | undefined;
  error: string | null;
  onGenerate: () => Promise<void>;
  onRetry?: () => void;
  onDecide: (
    field: "overview" | "genre" | "keyword",
    decision: "ACCEPTED" | "REJECTED",
    genreId?: string,
    replaceOverview?: boolean,
  ) => Promise<void>;
}
export function useEditorialAi(
  draftId: string,
  revision: number,
  onSaved: (draft: AiDraftReceipt) => void,
  task: EditorialTask = "OVERVIEW_GENRES",
) {
  const [state, setState] = useState<EditorialAiState | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const saved = useRef(onSaved),
    sequence = useRef(0),
    mounted = useRef(true),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    saved.current = onSaved;
  }, [onSaved]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  const send = useCallback(
    async (body: EditorialAiRequest, signal?: AbortSignal) => {
      const response = await fetch("/api/content/enrichment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, task }),
        cache: "no-store",
        ...(signal ? { signal } : {}),
      });
      const result = (await response.json()) as {
        ok: boolean;
        code?: string;
        error?: string;
        data?: { state: EditorialAiState | null; draft?: AiDraftReceipt };
      };
      if (
        result.code === "CONFLICT" &&
        body.action === "decide" &&
        body.field === "genre"
      )
        throw new Error(
          "The saved draft or AI suggestions changed. Your unsaved edits are still here. Check the latest suggestions before trying again.",
        );
      if (!response.ok || !result.ok || !result.data)
        throw new Error(
          result.error ??
            "AI enrichment is unavailable. Your draft is unchanged.",
        );
      return result.data;
    },
    [task],
  );
  const active = state?.status === "PENDING" || state?.status === "RUNNING";
  useEffect(() => {
    if (pending) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    async function poll() {
      const ticket = sequence.current;
      try {
        const result = await send({ action: "status", draftId }, abort.signal);
        if (disposed || ticket !== sequence.current) return;
        setState(result.state);
        setStatusError(null);
        if (
          result.state?.status === "PENDING" ||
          result.state?.status === "RUNNING"
        )
          timer = setTimeout(() => {
            void poll();
          }, 2000);
      } catch (cause) {
        if (!disposed && ticket === sequence.current)
          setStatusError(
            cause instanceof Error
              ? cause.message
              : "AI status could not be loaded.",
          );
      }
    }
    void poll();
    return () => {
      disposed = true;
      abort.abort();
      clearTimeout(timer);
    };
  }, [draftId, revision, active, pending, refresh, send]);
  async function mutate(
    input: EditorialAiRequest,
    onReceipt?: (draft: AiDraftReceipt) => void,
  ) {
    if (pending) return;
    const ticket = ++sequence.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPending(true);
    setError(null);
    setStatusError(null);
    try {
      const result = await send(input, abort.signal);
      if (!mounted.current || sequence.current !== ticket) return;
      if (input.action === "generate" && !result.state)
        throw new Error("AI discovery could not start. Try again.");
      setState(result.state);
      if (result.draft) (onReceipt ?? saved.current)(result.draft);
    } catch (cause) {
      if (mounted.current && sequence.current === ticket)
        setError(
          cause instanceof Error
            ? cause.message
            : "AI request failed. Your draft is unchanged.",
        );
    } finally {
      if (mounted.current && sequence.current === ticket) setPending(false);
    }
  }
  return {
    retryStatus: () => setRefresh((value) => value + 1),
    state,
    pending,
    error: error ?? statusError,
    generate: (currentRevision: number) =>
      mutate({
        action: "generate",
        draftId,
        revision: currentRevision,
        idempotencyKey: crypto.randomUUID(),
        regenerate: !!state,
      }),
    decide: (
      currentRevision: number,
      field: "overview" | "genre" | "keyword",
      decision: "ACCEPTED" | "REJECTED",
      genreId?: string,
      replaceOverview = false,
      onReceipt?: (draft: AiDraftReceipt) => void,
    ) =>
      state
        ? mutate(
            {
              action: "decide",
              draftId,
              revision: currentRevision,
              operationId: state.operationId,
              field,
              decision,
              replaceOverview,
              ...(genreId
                ? field === "keyword"
                  ? { keywordId: genreId }
                  : { genreId }
                : {}),
            },
            onReceipt,
          )
        : Promise.resolve(),
  };
}

"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "./button";

export function CoverProcessingStatus({
  endpoint,
  version = 0,
  onReady,
  onCancel,
  disabled = false,
}: {
  endpoint: string;
  version?: number;
  onReady: () => void;
  onCancel?: (() => void) | undefined;
  disabled?: boolean;
}) {
  const [message, setMessage] = useState<{
    text: string;
    pending: boolean;
    failed?: boolean;
  }>();
  const ready = useEffectEvent(onReady);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observedPending = false;

    async function poll() {
      try {
        const response = await fetch(`${endpoint}?status=1`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (observedPending && response.status >= 500)
            timer = setTimeout(() => void poll(), 5_000);
          return;
        }
        const job: unknown = await response.json();
        if (controller.signal.aborted) return;
        const state =
          job && typeof job === "object" && "state" in job ? job.state : null;
        if (
          state === "STAGING" ||
          state === "QUEUED" ||
          state === "PROCESSING"
        ) {
          observedPending = true;
          setMessage({
            pending: true,
            text:
              state === "PROCESSING"
                ? "Optimizing cover…"
                : "Cover queued for processing.",
          });
          timer = setTimeout(() => void poll(), 5_000);
        } else if (state === "FAILED") {
          const invalid =
            job &&
            typeof job === "object" &&
            "failureCode" in job &&
            job.failureCode === "INVALID_COVER_IMAGE";
          setMessage({
            pending: false,
            failed: true,
            text: invalid
              ? "Choose a valid, non-animated image at least 320 × 180 pixels."
              : "The cover could not be processed. Upload it again to retry.",
          });
        } else {
          setMessage(undefined);
          if (state === "READY" && (observedPending || version > 0)) ready();
        }
      } catch {
        if (!controller.signal.aborted && observedPending)
          timer = setTimeout(() => void poll(), 5_000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, version]);

  if (!message) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p
        role={message.failed ? "alert" : "status"}
        className={
          message.failed
            ? "text-sm text-danger"
            : "text-sm text-foreground-secondary"
        }
      >
        {message.text}
      </p>
      {message.pending && onCancel && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onCancel}
        >
          Cancel upload
        </Button>
      )}
    </div>
  );
}

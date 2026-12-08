"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@townhawll/ui";

export function RestoreTitleButton({
  id,
  title,
  revision,
}: {
  id: string;
  title: string;
  revision: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<"idle" | "working" | "restored">("idle");
  const [error, setError] = useState<string>();

  async function restore() {
    if (!window.confirm(`Restore “${title}” to the catalogue as unpublished?`))
      return;
    setStatus("working");
    setError(undefined);
    try {
      const response = await fetch(`/api/content/catalogue/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", revision, confirmed: true }),
      });
      const result = (await response.json()) as { ok: boolean; error?: string };
      if (!response.ok || !result.ok)
        throw new Error(result.error ?? "The title could not be restored.");
      setStatus("restored");
      router.refresh();
    } catch (cause) {
      setStatus("idle");
      setError(
        cause instanceof Error
          ? cause.message
          : "The title could not be restored.",
      );
    }
  }

  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={status !== "idle"}
        onClick={() => void restore()}
      >
        {status === "working"
          ? "Restoring…"
          : status === "restored"
            ? "Restored"
            : "Restore title"}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

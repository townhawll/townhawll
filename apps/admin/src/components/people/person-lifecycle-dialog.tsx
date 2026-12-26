"use client";

import { useState, type FormEvent } from "react";
import { Button, Input } from "@townhawll/ui";
import { mutatePerson, PeopleClientError } from "./people-client";

export type PersonLifecycleAction = "archive" | "restore" | "delete";

export function permanentDeleteBlockReason(person: {
  archivedAt: string | null;
  creditCount: number;
  canDeletePermanently: boolean;
  mappings: readonly { provider: string; providerPersonId: string }[];
}): string | null {
  if (!person.archivedAt) {
    return "Archive this person before permanent deletion.";
  }
  if (person.creditCount > 0) {
    return `Cannot permanently delete while linked to ${person.creditCount} title ${person.creditCount === 1 ? "credit" : "credits"}.`;
  }
  if (person.mappings.length > 0) {
    return "Cannot permanently delete while external provider mappings remain.";
  }
  if (!person.canDeletePermanently)
    return "Cannot permanently delete while portrait or other media records remain.";
  return null;
}

const copy: Record<
  PersonLifecycleAction,
  {
    title: string;
    description: string;
    confirmLabel: string;
    variant: "primary" | "secondary" | "destructive";
    placeholder: string;
  }
> = {
  archive: {
    title: "Archive person",
    description:
      "Archiving hides this person from active catalogue lists while preserving credits, history, and provider mappings. You can restore them later.",
    confirmLabel: "Archive person",
    variant: "secondary",
    placeholder: "Reason for archiving (at least 5 characters)",
  },
  restore: {
    title: "Restore person",
    description:
      "Restoring returns this person to active catalogue lists and makes them editable again.",
    confirmLabel: "Restore person",
    variant: "primary",
    placeholder: "Reason for restoring (at least 5 characters)",
  },
  delete: {
    title: "Delete person permanently",
    description:
      "This permanently removes the person record and cannot be undone. Only unreferenced archived people without media or provider links can be deleted.",
    confirmLabel: "Delete permanently",
    variant: "destructive",
    placeholder: "Reason for permanent deletion (at least 5 characters)",
  },
};

export function PersonLifecycleDialog({
  personId,
  personName,
  revision,
  action,
  onClose,
  onReload,
  onCompleted,
}: {
  personId: string;
  personName: string;
  revision: string;
  action: PersonLifecycleAction;
  onClose: () => void;
  onReload: () => void;
  onCompleted: (action: PersonLifecycleAction, newRevision?: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const meta = copy[action];
  const validReason = reason.trim().length >= 5;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!validReason || pending || conflict) return;
    setPending(true);
    setError(undefined);
    try {
      const trimmed = reason.trim();
      if (action === "delete") {
        await mutatePerson(personId, {
          action: "delete",
          revision,
          confirmed: true,
          reason: trimmed,
        });
        onCompleted("delete");
      } else {
        const saved = await mutatePerson(personId, {
          action,
          revision,
          confirmed: true,
          reason: trimmed,
        });
        onCompleted(action, saved.revision);
      }
    } catch (cause) {
      setConflict(
        cause instanceof PeopleClientError && cause.code === "CONFLICT",
      );
      setError(
        cause instanceof PeopleClientError
          ? cause.message
          : "Could not complete this lifecycle action.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="person-lifecycle-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="w-full max-w-md space-y-4 rounded-md border border-border-default bg-surface-1 p-5 shadow-xl"
      >
        <div>
          <h2
            id="person-lifecycle-heading"
            className="text-base font-semibold text-foreground-primary"
          >
            {meta.title}: {personName}
          </h2>
          <p className="mt-1.5 text-sm text-foreground-secondary">
            {meta.description}
          </p>
        </div>
        <label className="grid gap-1.5 text-xs font-medium text-foreground-secondary">
          Audit reason
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            minLength={5}
            maxLength={500}
            required
            disabled={pending}
            placeholder={meta.placeholder}
            autoFocus
          />
        </label>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </Button>
          {conflict ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onReload}
            >
              Reload latest
            </Button>
          ) : (
            <Button
              type="submit"
              variant={meta.variant}
              size="sm"
              disabled={pending || !validReason}
            >
              {pending ? "Working…" : meta.confirmLabel}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

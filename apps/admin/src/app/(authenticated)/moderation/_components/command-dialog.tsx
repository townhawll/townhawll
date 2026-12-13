"use client";

import { Button, Input } from "@townhawll/ui";
import { X } from "lucide-react";
import { useActionState, useId, useRef, useState } from "react";

import {
  submitModerationCommand,
  type ModerationCommand,
  type ModerationResult,
} from "../actions";

const initialState: ModerationResult = {};

export function ModerationDialog({
  label,
  description,
  command,
  offerResolution = false,
  destructive = false,
}: {
  label: string;
  description: string;
  command: ModerationCommand;
  offerResolution?: boolean;
  destructive?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <>
      <Button
        size="sm"
        variant={destructive ? "destructive" : "secondary"}
        onClick={() => {
          ref.current?.showModal();
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={id}
        onClose={() => setOpen(false)}
        onCancel={(event) => {
          if (ref.current?.querySelector('[aria-busy="true"]'))
            event.preventDefault();
        }}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-border-default bg-background p-5 text-foreground backdrop:bg-black/65"
      >
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id={id} className="text-lg font-semibold">
              {label}
            </h2>
            <p className="mt-1 text-sm text-foreground-secondary">
              {description}
            </p>
          </div>
          <Button
            aria-label="Close dialog"
            size="sm"
            variant="ghost"
            onClick={() => {
              if (!ref.current?.querySelector('[aria-busy="true"]'))
                ref.current?.close();
            }}
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </header>
        {open && (
          <CommandForm
            {...{ label, command, offerResolution, destructive }}
            close={() => ref.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}

function CommandForm({
  label,
  command,
  offerResolution,
  destructive,
  close,
}: {
  label: string;
  command: ModerationCommand;
  offerResolution: boolean;
  destructive: boolean;
  close: () => void;
}) {
  const [state, submit, pending] = useActionState(
    submitModerationCommand.bind(null, command),
    initialState,
  );
  const isNote = command.kind === "note";
  const [operationId] = useState(() =>
    command.kind === "enforce" ? crypto.randomUUID() : null,
  );
  const timed =
    command.kind === "enforce" &&
    (command.type === "RESTRICT" ||
      (command.type === "BAN" && command.temporary));

  if (state.ok)
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm">
          Moderation change saved.
        </p>
        <div className="flex justify-end">
          <Button onClick={close}>Done</Button>
        </div>
      </div>
    );
  return (
    <form action={submit} aria-busy={pending} className="space-y-4">
      {operationId && (
        <input type="hidden" name="operationId" value={operationId} />
      )}
      <fieldset className="space-y-3" disabled={pending}>
        {!isNote && (
          <label className="grid gap-1.5 text-sm">
            {command.kind === "enforce" ? "Internal reason" : "Reason"}
            <Input name="reason" minLength={3} maxLength={500} required />
          </label>
        )}
        {timed && (
          <label className="grid gap-1.5 text-sm">
            Expires at (UTC)
            <Input name="expiresAt" type="datetime-local" required />
          </label>
        )}
        {command.kind === "enforce" && (
          <label className="grid gap-1.5 text-sm">
            Reason visible to the user (optional)
            <Input name="userFacingReason" minLength={3} maxLength={500} />
            <span className="text-xs text-foreground-secondary">
              Leave blank to use a standard explanation. Keep identities and
              evidence in the internal fields.
            </span>
          </label>
        )}
        {(isNote || command.kind === "enforce") && (
          <label className="grid gap-1.5 text-sm">
            {isNote ? "Internal note" : "Internal note (optional)"}
            <textarea
              name="note"
              required={isNote}
              maxLength={1000}
              rows={3}
              className="rounded-md border border-border-default bg-surface-1 p-2"
            />
          </label>
        )}
        {offerResolution && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="resolveReport" value="yes" /> Resolve
            this report with the same reason
          </label>
        )}
        {!isNote && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirm" value="yes" required />{" "}
            Confirm this change
          </label>
        )}
      </fieldset>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-border-default pt-3">
        <Button variant="ghost" disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending}
          variant={destructive ? "destructive" : "primary"}
        >
          {pending ? "Saving…" : label}
        </Button>
      </div>
    </form>
  );
}

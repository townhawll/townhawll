"use client";

import { Button, cn, Input } from "@townhawll/ui";
import { AlertTriangle, CheckCircle2, Gavel, X } from "lucide-react";
import { useActionState, useId, useRef, useState } from "react";

import {
  submitModerationCommand,
  type ModerationCommand,
  type ModerationResult,
} from "../actions";
import { ModerationDialog } from "./command-dialog";

export interface DecisionOption {
  command: ModerationCommand;
  consequence?: string;
  description: string;
  destructive?: boolean;
  key: string;
  label: string;
  offerResolution?: boolean;
  timed?: boolean;
}

const initialState: ModerationResult = {};

export function ReportDecisionControls({
  canAct,
  canDismiss,
  canMarkInReview,
  options,
  reportId,
}: {
  canAct: boolean;
  canDismiss: boolean;
  canMarkInReview: boolean;
  options: readonly DecisionOption[];
  reportId: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>(options[0]?.key ?? "");
  const headingId = useId();

  if (!canAct) {
    return (
      <p className="text-xs text-foreground-muted">
        You have read-only moderation access.
      </p>
    );
  }

  const selected =
    options.find((option) => option.key === selectedKey) ?? options[0] ?? null;

  return (
    <div className="space-y-2.5">
      {options.length > 0 ? (
        <Button
          className="w-full justify-center"
          onClick={() => {
            setSelectedKey(options[0]?.key ?? "");
            dialogRef.current?.showModal();
            setOpen(true);
          }}
          size="sm"
          variant="primary"
        >
          <Gavel aria-hidden="true" className="size-4" />
          <span>Take Action</span>
        </Button>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        {canMarkInReview ? (
          <ModerationDialog
            command={{ kind: "transition", reportId, status: "IN_REVIEW" }}
            description="Move this report into the in-review queue."
            label="Mark as In Review"
          />
        ) : null}
        {canDismiss ? (
          <ModerationDialog
            command={{ kind: "transition", reportId, status: "DISMISSED" }}
            description="Close this report as dismissed without enforcement."
            label="Dismiss Report"
          />
        ) : null}
      </div>

      {options.length === 0 && !canMarkInReview && !canDismiss ? (
        <p className="text-xs text-foreground-muted">
          No further actions are available for this report.
        </p>
      ) : null}

      <dialog
        aria-labelledby={headingId}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-lg border border-border-default bg-background p-5 text-foreground shadow-overlay backdrop:bg-black/70"
        onCancel={(event) => {
          if (dialogRef.current?.querySelector('[aria-busy="true"]')) {
            event.preventDefault();
          }
        }}
        onClose={() => setOpen(false)}
        ref={dialogRef}
      >
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold" id={headingId}>
              Take Moderation Action
            </h2>
            <p className="mt-0.5 text-xs text-foreground-secondary">
              Select an action and provide the required justification.
            </p>
          </div>
          <Button
            aria-label="Close dialog"
            onClick={() => {
              if (!dialogRef.current?.querySelector('[aria-busy="true"]')) {
                dialogRef.current?.close();
              }
            }}
            size="sm"
            variant="ghost"
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </header>

        {open && selected ? (
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-xs font-medium text-foreground-secondary">
                Action
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {options.map((option) => {
                  const active = option.key === selected.key;
                  return (
                    <button
                      className={cn(
                        "cursor-pointer rounded-md border px-3 py-2 text-left text-xs transition-colors",
                        active
                          ? option.destructive
                            ? "border-danger/60 bg-danger/10 text-foreground"
                            : "border-accent/60 bg-accent-muted text-foreground"
                          : "border-border-subtle bg-surface-1 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                      )}
                      key={option.key}
                      onClick={() => setSelectedKey(option.key)}
                      type="button"
                    >
                      <span className="block font-medium">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <DecisionForm
              close={() => dialogRef.current?.close()}
              key={selected.key}
              option={selected}
            />
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

function DecisionForm({
  close,
  option,
}: {
  close: () => void;
  option: DecisionOption;
}) {
  const [state, submit, pending] = useActionState(
    submitModerationCommand.bind(null, option.command),
    initialState,
  );
  const [operationId] = useState(() =>
    option.command.kind === "enforce" ? crypto.randomUUID() : null,
  );

  if (state.ok) {
    return (
      <div className="space-y-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4">
        <div className="flex items-center gap-2 text-sm font-medium text-emerald-300">
          <CheckCircle2 aria-hidden="true" className="size-4" />
          <p role="status">Moderation action saved.</p>
        </div>
        <div className="flex justify-end">
          <Button onClick={close} size="sm">
            Done
          </Button>
        </div>
      </div>
    );
  }

  const isEnforce = option.command.kind === "enforce";

  return (
    <form action={submit} aria-busy={pending} className="space-y-4">
      {operationId ? (
        <input name="operationId" type="hidden" value={operationId} />
      ) : null}

      <div
        className={cn(
          "rounded-md border p-3 text-xs",
          option.destructive
            ? "border-danger/35 bg-danger/10 text-foreground"
            : "border-border-subtle bg-surface-1 text-foreground-secondary",
        )}
      >
        <div className="flex items-start gap-2">
          {option.destructive ? (
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-danger"
            />
          ) : null}
          <div className="space-y-1">
            <p className="font-medium text-foreground">{option.description}</p>
            {option.consequence ? <p>{option.consequence}</p> : null}
          </div>
        </div>
      </div>

      <fieldset className="space-y-3" disabled={pending}>
        <label className="grid gap-1.5 text-sm">
          <span>{isEnforce ? "Internal reason" : "Reason"}</span>
          <Input maxLength={500} minLength={3} name="reason" required />
        </label>

        {option.timed ? (
          <label className="grid gap-1.5 text-sm">
            <span>Expires at (UTC)</span>
            <Input name="expiresAt" required type="datetime-local" />
          </label>
        ) : null}

        {isEnforce ? (
          <>
            <label className="grid gap-1.5 text-sm">
              <span>User-facing reason (optional)</span>
              <Input maxLength={500} minLength={3} name="userFacingReason" />
              <span className="text-xs text-foreground-muted">
                Leave blank to use a standard explanation. Keep reporter
                identities and internal evidence private.
              </span>
            </label>

            <label className="grid gap-1.5 text-sm">
              <span>Internal moderator note (optional)</span>
              <textarea
                className="rounded-md border border-border-default bg-surface-1 p-2 text-sm"
                maxLength={1000}
                name="note"
                rows={2}
              />
            </label>
          </>
        ) : null}

        {option.offerResolution ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              defaultChecked
              name="resolveReport"
              type="checkbox"
              value="yes"
            />
            <span>Mark report as resolved alongside this action</span>
          </label>
        ) : null}

        <label className="flex items-center gap-2 text-sm">
          <input name="confirm" required type="checkbox" value="yes" />
          <span>Confirm {option.label.toLowerCase()}</span>
        </label>
      </fieldset>

      {state.error ? (
        <p className="text-sm text-danger" role="alert">
          {state.error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button
          disabled={pending}
          onClick={close}
          size="sm"
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          disabled={pending}
          size="sm"
          type="submit"
          variant={option.destructive ? "destructive" : "primary"}
        >
          {pending ? "Saving…" : option.label}
        </Button>
      </div>
    </form>
  );
}

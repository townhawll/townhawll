"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import {
  reportExplanationLimit,
  reportReasonLabels,
  reportReasonsByTarget,
  reportTargetLabels,
  submitReportSchema,
  type ReportInput,
  type ReportTarget,
} from "@townhawll/content/report-contracts";
import { Button, buttonVariants, Select } from "@townhawll/ui";
import { Flag } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition, type ReactNode } from "react";

import { ContextOptions } from "@/components/context-options";
import { CollectionDialog } from "@/components/collections/collection-dialog";
import { submitReportAction } from "@/lib/report-actions";

type ReportProps = {
  target: ReportTarget;
  signInHref?: string | undefined;
};

export function ReportMenu({
  target,
  signInHref,
  children,
}: ReportProps & { children?: ReactNode }) {
  return (
    <ContextOptions label={`${reportTargetLabels[target.targetType]} options`}>
      <ReportDialog target={target} signInHref={signInHref} />
      {children}
    </ContextOptions>
  );
}

export function ReportDialog({ target, signInHref }: ReportProps) {
  const label =
    target.targetType === "TITLE"
      ? "Report an issue"
      : `Report ${reportTargetLabels[target.targetType]}`;
  return (
    <CollectionDialog
      title={label}
      variant="ghost"
      trigger={
        <>
          <Flag aria-hidden="true" className="size-3.5" />
          {label}
        </>
      }
    >
      {(close) =>
        signInHref ? (
          <div className="space-y-4">
            <p className="text-sm text-foreground-secondary">
              Sign in to submit a report.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Link
                href={signInHref}
                className={buttonVariants({ size: "md" })}
              >
                Sign in
              </Link>
            </div>
          </div>
        ) : (
          <ReportForm target={target} close={close} />
        )
      }
    </CollectionDialog>
  );
}

function ReportForm({
  target,
  close,
}: {
  target: ReportTarget;
  close: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState<ReportInput["reason"]>();
  const [explanation, setExplanation] = useState("");
  const [error, setError] = useState<string>();
  const [received, setReceived] = useState(false);
  const [pending, start] = useTransition();

  if (received)
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm">
          Your report has been received for review.
        </p>
        <div className="flex justify-end">
          <Button onClick={close}>Done</Button>
        </div>
      </div>
    );

  return (
    <form
      aria-busy={pending}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (!reason) return setError("Choose a report reason.");
        const result = submitReportSchema.safeParse({
          ...target,
          reason,
          explanation,
        });
        if (!result.success)
          return setError(
            result.error.issues[0]?.message ?? "Check the report details.",
          );
        setError(undefined);
        start(async () => {
          try {
            const response = await submitReportAction(result.data);
            if (response.ok) setReceived(true);
            else setError(response.error);
          } catch {
            setError("Could not submit your report. Please try again.");
          }
        });
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={`${id}-reason`} className="text-sm font-medium">
          Reason
        </label>
        <Select<ReportInput["reason"] | "">
          id={`${id}-reason`}
          placeholder="Select a reason"
          options={reportReasonsByTarget[target.targetType].map((value) => ({
            value,
            label: reportReasonLabels[value],
          }))}
          value={reason ?? ""}
          onValueChange={(value) => {
            setReason(value || undefined);
            setError(undefined);
          }}
          disabled={pending}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-explanation`} className="text-sm font-medium">
          Additional explanation
          {reason !== "OTHER" && (
            <span className="font-normal text-foreground-secondary">
              {" "}
              (optional)
            </span>
          )}
        </label>
        <textarea
          id={`${id}-explanation`}
          className="w-full rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm focus-visible:outline-2"
          rows={4}
          maxLength={reportExplanationLimit}
          required={reason === "OTHER"}
          disabled={pending}
          value={explanation}
          onChange={(event) => setExplanation(event.target.value)}
        />
        <p className="text-right text-xs text-foreground-secondary">
          {explanation.length}/{reportExplanationLimit.toLocaleString("en")}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          <CommunityFeedback message={error} />
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={close} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Submitting\u2026" : "Submit report"}
        </Button>
      </div>
    </form>
  );
}

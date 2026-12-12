"use client";

import { Button, Input } from "@townhawll/ui";
import { useActionState } from "react";

import {
  HealthActionList,
  StandingNotice,
} from "@/components/account-health/health-summary";
import { requestStatusCode, verifyStatusCode } from "./actions";

export function SuspensionForms() {
  const [request, send, sending] = useActionState(requestStatusCode, {});
  const [verify, check, checking] = useActionState(verifyStatusCode, {});
  const result = verify.result;
  if (result) {
    if (result.standing === "ended")
      return (
        <p role="status" className="text-sm">
          This account has no active suspension.
        </p>
      );
    return (
      <div role="status" className="space-y-4">
        <StandingNotice standing={result.standing} />
        <HealthActionList
          actions={result.active}
          empty="No individual action details are available."
        />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <form action={send} className="space-y-3">
        <label className="grid gap-1.5 text-sm">
          Account email{" "}
          <Input
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
          />
        </label>
        {request.error && (
          <p role="alert" className="text-sm text-danger">
            {request.error}
          </p>
        )}
        {request.sent && (
          <p role="status" className="text-sm text-foreground-secondary">
            If this email is linked to a suspended account, a one-time code will
            arrive shortly.
          </p>
        )}
        <Button disabled={sending} type="submit">
          {sending ? "Requesting…" : "Send code"}
        </Button>
      </form>
      <form
        action={check}
        className="space-y-3 border-t border-border-subtle pt-4"
      >
        <label className="grid gap-1.5 text-sm">
          Email code{" "}
          <Input
            name="code"
            autoComplete="one-time-code"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={80}
            required
          />
        </label>
        {verify.error && (
          <p role="alert" className="text-sm text-danger">
            {verify.error}
          </p>
        )}
        <Button disabled={checking} type="submit" variant="secondary">
          {checking ? "Checking…" : "View suspension"}
        </Button>
      </form>
    </div>
  );
}

"use client";

import { Button } from "@townhawll/ui";

export default function ModerationError({ reset }: { reset: () => void }) {
  return (
    <section className="space-y-3 rounded-lg border border-border-default p-5">
      <h1 className="font-semibold">Moderation records unavailable</h1>
      <p className="text-sm text-foreground-secondary">
        Try loading the page again.
      </p>
      <Button onClick={reset}>Try again</Button>
    </section>
  );
}

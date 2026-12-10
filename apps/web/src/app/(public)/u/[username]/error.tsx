"use client";

import { Button } from "@townhawll/ui";

export default function ProfileError({ reset }: { reset: () => void }) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-3 py-6">
      <h1 className="text-xl font-semibold">Could not load this profile</h1>
      <Button onClick={reset} size="sm" variant="secondary">
        Try again
      </Button>
    </div>
  );
}

"use client";

import { Button } from "@townhawll/ui";

export default function CollectionsError({ reset }: { reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg space-y-3 py-12 text-center">
      <h1 className="text-2xl font-semibold">Could not load collections</h1>
      <Button variant="secondary" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}

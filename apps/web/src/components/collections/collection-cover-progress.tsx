"use client";

import { CoverProcessingStatus } from "@townhawll/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function CollectionCoverProgress({ id }: { id: string }) {
  const router = useRouter();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const endpoint = `/api/collections/${encodeURIComponent(id)}/cover`;
  return (
    <>
      <CoverProcessingStatus
        endpoint={endpoint}
        version={version}
        disabled={pending}
        onReady={() => router.refresh()}
        onCancel={() => {
          setError("");
          start(async () => {
            try {
              const response = await fetch(`${endpoint}?cancel=1`, {
                method: "DELETE",
                mode: "same-origin",
              });
              if (!response.ok) throw new Error();
              setVersion((value) => value + 1);
            } catch {
              setError("Could not cancel the cover upload.");
            }
          });
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}

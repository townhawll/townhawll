"use client";

import { Button } from "@townhawll/ui";
import { Ban } from "lucide-react";
import { useState, useTransition } from "react";

import { CollectionDialog } from "@/components/collections/collection-dialog";
import { changeUserBlockAction } from "@/lib/user-block-actions";

export function UserBlockDialog({
  userId,
  displayName,
  unblock = false,
}: {
  userId: string;
  displayName: string;
  unblock?: boolean;
}) {
  const title = unblock ? "Unblock user" : "Block user";
  return (
    <CollectionDialog
      title={title}
      variant={unblock ? "secondary" : "ghost"}
      trigger={
        <>
          <Ban aria-hidden="true" className="size-3.5" />
          {title}
        </>
      }
    >
      {(close) => (
        <BlockForm {...{ userId, displayName, unblock, title, close }} />
      )}
    </CollectionDialog>
  );
}

function BlockForm({
  userId,
  displayName,
  unblock,
  title,
  close,
}: {
  userId: string;
  displayName: string;
  unblock: boolean;
  title: string;
  close: () => void;
}) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <div aria-busy={pending} className="space-y-4">
      <p className="text-sm text-foreground-secondary">
        {unblock
          ? `Remove your block on ${displayName}? Their privacy settings will still apply.`
          : `Block ${displayName}? While signed in, neither of you can see the other's profile, reviews, or community collections, or like each other's content. They won't be notified.`}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={close} disabled={pending}>
          Cancel
        </Button>
        <Button
          variant={unblock ? "primary" : "destructive"}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(undefined);
              const result = await changeUserBlockAction(userId, !unblock);
              setError(result.error);
            })
          }
        >
          {pending ? "Saving…" : title}
        </Button>
      </div>
    </div>
  );
}

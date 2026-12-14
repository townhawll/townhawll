"use client";

import { Button, Input } from "@townhawll/ui";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { createFranchise } from "./actions";
import { FranchiseTypeSelect, franchisePath } from "./shared";

export function CreateFranchiseButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <>
      <Button type="button" onClick={() => dialog.current?.showModal()}>
        <Plus aria-hidden="true" className="size-4" /> Create franchise
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="create-franchise-title"
        className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-border-default bg-surface-1 p-5 text-foreground backdrop:bg-black/65"
      >
        <form
          className="space-y-4"
          action={(data) => {
            setError("");
            start(async () => {
              try {
                const result = await createFranchise({
                  name: data.get("name"),
                  type: data.get("type"),
                  description: data.get("description"),
                });
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                dialog.current?.close();
                router.push(`${franchisePath}/${result.id}`);
              } catch {
                setError("Could not create the franchise. Try again.");
              }
            });
          }}
        >
          <h2 id="create-franchise-title" className="text-lg font-semibold">
            Create franchise
          </h2>
          <label className="grid gap-1.5 text-sm">
            Name
            <Input name="name" required maxLength={150} />
          </label>
          <FranchiseTypeSelect value="FRANCHISE" />
          <label className="grid gap-1.5 text-sm">
            Description
            <textarea
              name="description"
              maxLength={2000}
              rows={3}
              className="rounded-md border border-border-default bg-background p-2 focus-visible:border-accent focus-visible:outline-none"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create franchise"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}

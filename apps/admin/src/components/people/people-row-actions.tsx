"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import type { PeopleList } from "@townhawll/content/people-contracts";
import { Button, useDropdown } from "@townhawll/ui";
import {
  permanentDeleteBlockReason,
  PersonLifecycleDialog,
  type PersonLifecycleAction,
} from "./person-lifecycle-dialog";

type PersonItem = PeopleList["items"][number];

export function PeopleRowActions({
  person,
  canDelete,
}: {
  person: PersonItem;
  canDelete: boolean;
}) {
  const router = useRouter();
  const {
    open,
    toggle,
    close,
    root,
    trigger,
    panel,
    panelId,
    onBlur,
    onKeyDown,
  } = useDropdown(usePathname());
  const anchorRef = useRef<HTMLButtonElement>(null);
  const registerTrigger = useCallback(
    (element: HTMLButtonElement | null) => {
      anchorRef.current = element;
      trigger(element);
    },
    [trigger],
  );
  const positionPanel = useCallback(
    (element: HTMLDivElement | null) => {
      panel(element);
      const anchor = anchorRef.current?.getBoundingClientRect();
      if (element && anchor) {
        element.style.top = `${anchor.bottom + 4}px`;
        element.style.left = `${anchor.right - element.offsetWidth}px`;
      }
    },
    [panel],
  );
  const [dialogAction, setDialogAction] =
    useState<PersonLifecycleAction | null>(null);
  const deleteReason = permanentDeleteBlockReason(person);

  return (
    <div
      className="relative flex items-center justify-end gap-1.5"
      ref={root}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <Link
        href={`/content/people/${person.id}`}
        className="rounded-sm border border-border-default px-2.5 py-1 text-xs font-medium text-foreground-primary hover:bg-surface-2"
      >
        Edit
      </Link>
      {canDelete && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`More actions for ${person.name}`}
            aria-expanded={open}
            aria-haspopup="menu"
            aria-controls={open ? panelId : undefined}
            ref={registerTrigger}
            onClick={toggle}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </Button>
          {open && (
            <div
              role="menu"
              id={panelId}
              ref={positionPanel}
              className="fixed z-20 w-44 rounded-md border border-border-default bg-surface-1 py-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                className="block w-full px-3 py-1.5 text-left text-xs text-foreground-primary hover:bg-surface-2"
                onClick={() => {
                  close();
                  setDialogAction(person.archivedAt ? "restore" : "archive");
                }}
              >
                {person.archivedAt ? "Restore person" : "Archive person"}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!person.canDeletePermanently}
                title={deleteReason ?? undefined}
                className="block w-full px-3 py-1.5 text-left text-xs text-destructive hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => {
                  close();
                  setDialogAction("delete");
                }}
              >
                Delete permanently
              </button>
            </div>
          )}
        </>
      )}
      {dialogAction && (
        <PersonLifecycleDialog
          personId={person.id}
          personName={person.name}
          revision={person.revision}
          action={dialogAction}
          onClose={() => setDialogAction(null)}
          onReload={() => {
            setDialogAction(null);
            router.refresh();
          }}
          onCompleted={() => {
            setDialogAction(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

"use client";

import { Button } from "@townhawll/ui";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function CollectionDialog({
  title,
  trigger,
  variant = "secondary",
  children,
}: {
  title: string;
  trigger: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  children: (close: () => void) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  function close() {
    setOpen(false);
  }
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        onClick={() => {
          setOpen(true);
        }}
      >
        {trigger}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={id}
        onClose={() => setOpen(false)}
        onCancel={(event) => {
          if (dialog.current?.querySelector('[aria-busy="true"]'))
            event.preventDefault();
        }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-xl border border-border-default bg-background p-0 text-foreground backdrop:bg-black/65 open:flex sm:inset-0 sm:m-auto sm:w-[calc(100%-2rem)] sm:rounded-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border-subtle px-5 py-3 sm:px-6">
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          <Button
            aria-label="Close dialog"
            size="sm"
            variant="ghost"
            onClick={() => {
              if (!dialog.current?.querySelector('[aria-busy="true"]')) close();
            }}
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
          {open && children(close)}
        </div>
      </dialog>
    </>
  );
}

"use client";

import { useDropdownDismissal, useDropdownPosition } from "@townhawll/ui";
import { Ellipsis } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export function ContextOptions({
  label,
  children,
  triggerClassName = "grid size-8 cursor-pointer list-none place-items-center rounded-md text-foreground-secondary hover:bg-surface-hover [&::-webkit-details-marker]:hidden",
  panelClassName = "absolute top-full right-0 z-10 grid min-w-28 rounded-md border border-border-default bg-surface-2 p-1",
}: {
  label: string;
  children: ReactNode;
  triggerClassName?: string;
  panelClassName?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  const close = useCallback(() => {
    const details = detailsRef.current;
    // Reporting opens a modal inside the disclosure. Keep it mounted until
    // the modal has closed.
    if (details && !details.querySelector("dialog[open]")) details.open = false;
  }, []);
  useLayoutEffect(() => close(), [close, pathname]);
  useDropdownDismissal(open, detailsRef, triggerRef, close);
  useDropdownPosition(open, triggerRef, panelRef);
  useEffect(() => {
    const details = detailsRef.current;
    if (!open || !details) return;
    function onDialogClose(event: Event) {
      if (!(event.target instanceof HTMLDialogElement)) return;
      close();
      triggerRef.current?.focus({ preventScroll: true });
    }
    details.addEventListener("close", onDialogClose, true);
    return () => details.removeEventListener("close", onDialogClose, true);
  }, [close, open]);

  return (
    <details
      ref={detailsRef}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="relative text-xs"
    >
      <summary ref={triggerRef} aria-label={label} className={triggerClassName}>
        <Ellipsis aria-hidden="true" className="size-4" />
      </summary>
      <div
        ref={panelRef}
        className={panelClassName}
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("a[href]")
          )
            close();
        }}
      >
        {children}
      </div>
    </details>
  );
}

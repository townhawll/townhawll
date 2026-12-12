"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function ContextOptions({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const details = detailsRef.current;
    if (!open || !details) return;

    const dismissOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(details)) details.open = false;
    };

    document.addEventListener("pointerdown", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
    };
  }, [open]);

  return (
    <details
      ref={detailsRef}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        const details = event.currentTarget;
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !details.open ||
          details.querySelector("dialog[open]")
        )
          return;
        details.open = false;
        triggerRef.current?.focus();
      }}
      className="relative text-xs"
    >
      <summary
        ref={triggerRef}
        aria-label={label}
        className="grid size-8 cursor-pointer list-none place-items-center rounded-md text-foreground-secondary hover:bg-surface-hover [&::-webkit-details-marker]:hidden"
      >
        <Ellipsis aria-hidden="true" className="size-4" />
      </summary>
      <div className="absolute top-full right-0 z-10 grid min-w-28 rounded-md border border-border-default bg-surface-2 p-1">
        {children}
      </div>
    </details>
  );
}

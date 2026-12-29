"use client";

import { useEffect } from "react";

export function useUnsavedChangesGuard(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    function confirmLink(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        link.href === location.href ||
        link.getAttribute("href")?.startsWith("#")
      )
        return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", protect);
    document.addEventListener("click", confirmLink, true);
    return () => {
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("click", confirmLink, true);
    };
  }, [dirty, message]);
}

export function useGameContentLeaveGuard(dirty: boolean) {
  useUnsavedChangesGuard(
    dirty,
    "Leave without saving your game content changes?",
  );
}

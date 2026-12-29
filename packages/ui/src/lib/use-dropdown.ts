"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";

export function useDropdownScrollDismissal(
  open: boolean,
  trigger: RefObject<HTMLElement | null>,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;

    function onScroll(event: Event) {
      const target = event.target;
      if (
        target === window ||
        target === document ||
        (target instanceof Element && target.contains(trigger.current))
      )
        close();
    }

    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("popstate", close);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("popstate", close);
    };
  }, [close, open, trigger]);
}

export function useDropdownDismissal(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  trigger: RefObject<HTMLElement | null>,
  close: () => void,
) {
  useDropdownScrollDismissal(open, trigger, close);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      const element = root.current;
      if (element && !event.composedPath().includes(element)) close();
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        root.current?.querySelector("dialog[open]")
      )
        return;

      event.preventDefault();
      close();
      trigger.current?.focus({ preventScroll: true });
    }

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [close, open, root, trigger]);
}

export function useDropdownPosition(
  open: boolean,
  trigger: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const anchor = trigger.current;
    const element = panel.current;
    if (!open || !anchor || !element) return;

    const padding = 8;
    const viewport = document.documentElement;
    element.style.maxWidth = `${Math.max(0, viewport.clientWidth - padding * 2)}px`;
    const anchorRect = anchor.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const gap = Math.max(0, rect.top - anchorRect.bottom);
    const below = Math.max(0, viewport.clientHeight - padding - rect.top);
    const above = Math.max(0, anchorRect.top - gap - padding);
    const flip = rect.height > below && above > below;
    const maxHeight = flip ? above : below;
    const left = Math.max(
      padding,
      Math.min(rect.left, viewport.clientWidth - padding - rect.width),
    );
    const top = flip
      ? anchorRect.top - gap - Math.min(rect.height, maxHeight)
      : rect.top;

    element.style.maxHeight = `${maxHeight}px`;
    // Allow long lists to scroll. Short panels keep their existing overflow
    // so a nested dialog or disclosure can still use its normal layout.
    if (rect.height > maxHeight) {
      element.style.overflowY = "auto";
      element.style.overscrollBehaviorY = "contain";
    }
    element.style.translate = `${left - rect.left}px ${top - rect.top}px`;

    return () => {
      element.style.removeProperty("max-width");
      element.style.removeProperty("max-height");
      element.style.removeProperty("overflow-y");
      element.style.removeProperty("overscroll-behavior-y");
      element.style.removeProperty("translate");
    };
  }, [open, panel, trigger]);
}

export function useDropdown(route?: string) {
  const [open, setOpen] = useState(false);
  const [previousRoute, setPreviousRoute] = useState(route);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  if (route !== previousRoute) {
    setPreviousRoute(route);
    setOpen(false);
  }

  const close = useCallback(() => setOpen(false), []);
  useDropdownDismissal(open, root, trigger, close);
  useDropdownPosition(open, trigger, panel);

  function closeAndFocus() {
    close();
    trigger.current?.focus({ preventScroll: true });
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (
      open &&
      event.relatedTarget instanceof Node &&
      !event.currentTarget.contains(event.relatedTarget)
    )
      close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return;
    const { key, target } = event;
    const fromTrigger = target === trigger.current;
    const menuItemSelector =
      '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])';
    if (
      !fromTrigger &&
      (!open ||
        !(target instanceof HTMLElement) ||
        !panel.current?.contains(target) ||
        !target.matches(menuItemSelector))
    )
      return;
    const keys = fromTrigger
      ? ["ArrowDown", "ArrowUp"]
      : ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(key)) return;

    function focusItem() {
      const items = Array.from(
        panel.current?.querySelectorAll<HTMLElement>(menuItemSelector) ?? [],
      );
      const index = items.findIndex((item) => item === target);
      const next =
        key === "Home" || (fromTrigger && key === "ArrowDown")
          ? 0
          : key === "End" || (fromTrigger && key === "ArrowUp")
            ? items.length - 1
            : (index + (key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length;
      items[next]?.focus();
    }

    event.preventDefault();
    if (open) focusItem();
    else {
      setOpen(true);
      requestAnimationFrame(focusItem);
    }
  }

  return {
    open,
    setOpen,
    close,
    closeAndFocus,
    root: useCallback((node: HTMLDivElement | null) => {
      root.current = node;
    }, []),
    trigger: useCallback((node: HTMLButtonElement | null) => {
      trigger.current = node;
    }, []),
    panel: useCallback((node: HTMLDivElement | null) => {
      panel.current = node;
    }, []),
    panelId,
    onBlur,
    onKeyDown,
    toggle: () => setOpen((value) => !value),
  };
}

"use client";

import { Button, cn } from "@townhawll/ui";
import { Bell } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { countUnreadNotificationsAction } from "@/lib/notification-actions";
import { NotificationInbox } from "./notification-inbox";

const pollInterval = 60_000;

export function NotificationPopover({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  const [previousPathname, setPreviousPathname] = useState(pathname);
  const [unread, setUnread] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = useRef(false);
  const inFlight = useRef(false);
  const countRevision = useRef(0);
  const lastRequested = useRef(0);
  const panelId = useId();
  const headingId = useId();
  if (pathname !== previousPathname) {
    setPreviousPathname(pathname);
    setOpen(false);
  }

  const refreshCount = useCallback(async function refreshCount() {
    if (
      !active.current ||
      inFlight.current ||
      document.visibilityState !== "visible" ||
      !document.hasFocus()
    )
      return;
    inFlight.current = true;
    const revision = countRevision.current;
    lastRequested.current = Date.now();
    try {
      const result = await countUnreadNotificationsAction();
      if (result.ok && active.current && revision === countRevision.current)
        setUnread(result.data);
    } catch {
      // Keep the last successful count until focus or polling retries.
    } finally {
      inFlight.current = false;
      if (revision !== countRevision.current) void refreshCount();
    }
  }, []);

  const reconcileCount = useCallback(
    (change: { cleared: true } | { read: number }) => {
      if (!active.current) return;
      countRevision.current++;
      if ("cleared" in change) setUnread(0);
      else
        setUnread((count) =>
          count === null ? null : Math.max(0, count - change.read),
        );
      void refreshCount();
    },
    [refreshCount],
  );

  useEffect(() => {
    active.current = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    function pause() {
      clearInterval(timer);
      timer = undefined;
    }
    function resume() {
      if (document.visibilityState !== "visible" || !document.hasFocus()) {
        pause();
        return;
      }
      if (Date.now() - lastRequested.current >= 10_000) void refreshCount();
      timer ??= setInterval(() => void refreshCount(), pollInterval);
    }
    resume();
    window.addEventListener("focus", resume);
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active.current = false;
      pause();
      window.removeEventListener("focus", resume);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refreshCount]);

  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        close();
    }
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        container.current?.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      close();
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [close, open]);

  return (
    <div
      ref={container}
      className="relative"
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget) &&
          !event.currentTarget.querySelector("dialog[open]")
        )
          close();
      }}
    >
      <Button
        ref={trigger}
        size="sm"
        variant="ghost"
        className={cn(
          "relative size-9 rounded-md px-0",
          open && "bg-surface-2 text-foreground",
        )}
        aria-label={
          unread
            ? `Notifications, ${unread > 99 ? "99+" : unread} unread`
            : "Notifications"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen(!open);
          if (!open) void refreshCount();
        }}
      >
        <Bell aria-hidden="true" className="size-[18px]" />
        {!!unread && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[9px] leading-none font-semibold text-background tabular-nums ring-2 ring-background"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Button>
      {open && (
        <section
          id={panelId}
          role="dialog"
          aria-labelledby={headingId}
          className="fixed inset-x-2 top-[3.75rem] z-50 flex max-h-[min(32rem,calc(100dvh-9rem))] flex-col overflow-hidden rounded-lg border border-border-default bg-surface-1 sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-96 md:max-h-[min(32rem,calc(100dvh-5rem))]"
        >
          <NotificationInbox
            headingId={headingId}
            onNavigate={close}
            onCountChange={reconcileCount}
          />
        </section>
      )}
    </div>
  );
}

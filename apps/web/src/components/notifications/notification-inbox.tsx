"use client";

import type {
  NotificationCursor,
  NotificationItem,
} from "@townhawll/notifications";
import { Button, Spinner } from "@townhawll/ui";
import { useCallback, useEffect, useRef, useState } from "react";

import { CollectionDialog } from "@/components/collections/collection-dialog";
import {
  clearNotificationsAction,
  listNotificationsAction,
  markNotificationsReadAction,
} from "@/lib/notification-actions";
import { NotificationRow } from "./notification-row";

export function NotificationInbox({
  headingId,
  onNavigate,
  onCountChange,
}: {
  headingId: string;
  onNavigate: () => void;
  onCountChange: (change: { cleared: true } | { read: number }) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [cursor, setCursor] = useState<NotificationCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string>();
  const [readError, setReadError] = useState<string>();
  const [clearError, setClearError] = useState<string>();
  const [clearing, setClearing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const pageRequest = useRef<AbortController | null>(null);
  const sent = useRef(new Set<string>());
  const clearPending = useRef(false);

  const loadPage = useCallback(async (next?: NotificationCursor) => {
    if (pageRequest.current || clearPending.current) return;
    // Server actions can't be aborted in flight. Only the matching request may update this panel.
    const request = new AbortController();
    pageRequest.current = request;
    setLoading(true);
    setPageError(undefined);
    try {
      const result = await listNotificationsAction(
        next ? { cursor: next } : {},
      );
      if (request.signal.aborted) return;
      if (!result.ok) {
        setPageError(result.error);
        return;
      }
      const page = result.data;
      setItems((old) => (next ? [...old, ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch {
      if (!request.signal.aborted)
        setPageError("Could not load notifications. Try again.");
    } finally {
      if (pageRequest.current === request) {
        pageRequest.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    heading.current?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => void loadPage());
    return () => {
      cancelAnimationFrame(frame);
      mounted.current = false;
      pageRequest.current?.abort();
      pageRequest.current = null;
    };
  }, [loadPage]);

  useEffect(() => {
    const root = scroller.current;
    const button = sentinel.current;
    if (!root || !button || !cursor || loading || pageError || clearing) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadPage(cursor);
      },
      { root, rootMargin: "0px 0px 48px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [cursor, loading, pageError, clearing, loadPage]);

  useEffect(() => {
    const root = scroller.current;
    if (!root || readError || clearing) return;
    const visible = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function markVisible() {
      const ids = [...visible].filter((id) => !sent.current.has(id));
      if (
        !ids.length ||
        clearPending.current ||
        document.visibilityState !== "visible"
      )
        return;
      const batch = new Set(ids);
      batch.forEach((id) => sent.current.add(id));
      const result = await markNotificationsReadAction(ids).catch(() => null);
      if (!result?.ok) {
        batch.forEach((id) => sent.current.delete(id));
        if (mounted.current)
          setReadError(result?.error ?? "Could not update read status.");
        return;
      }
      onCountChange({ read: result.data.count });
      if (!mounted.current) return;
      const readAt = new Date().toISOString();
      setItems((current) =>
        current.map((item) =>
          batch.has(item.id) && !item.readAt ? { ...item, readAt } : item,
        ),
      );
    }

    function queueRead() {
      clearTimeout(timer);
      timer = setTimeout(() => void markVisible(), 150);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-unread-notification");
          if (!id) continue;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35)
            visible.add(id);
          else visible.delete(id);
        }
        queueRead();
      },
      { root, threshold: 0.35 },
    );
    root
      .querySelectorAll("[data-unread-notification]")
      .forEach((row) => observer.observe(row));
    document.addEventListener("visibilitychange", queueRead);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", queueRead);
    };
  }, [items, clearing, readError, onCountChange]);

  async function clearInbox(close: () => void) {
    if (clearPending.current) return;
    clearPending.current = true;
    setClearing(true);
    setClearError(undefined);
    const result = await clearNotificationsAction().catch(() => null);
    clearPending.current = false;
    if (result?.ok) onCountChange({ cleared: true });
    if (!mounted.current) return;
    setClearing(false);
    if (!result?.ok) {
      setClearError(
        result?.error ?? "Could not clear notifications. Try again.",
      );
      return;
    }
    close();
    pageRequest.current?.abort();
    pageRequest.current = null;
    sent.current.clear();
    setItems([]);
    setCursor(null);
    setReadError(undefined);
    requestAnimationFrame(() =>
      heading.current?.focus({ preventScroll: true }),
    );
    void loadPage();
  }

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5">
        <h2
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold outline-none!"
        >
          Notifications
        </h2>
        {items.length > 0 && (
          <CollectionDialog
            title="Clear all notifications?"
            trigger={<span className="text-xs">Clear all</span>}
            variant="ghost"
          >
            {(close) => (
              <div className="space-y-4" aria-busy={clearing}>
                <p className="text-sm text-foreground-secondary">
                  Your Account Health history and activity will remain available
                  after you clear your notifications.
                </p>
                {clearError && (
                  <p role="alert" className="text-sm text-danger">
                    {clearError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={clearing}
                    onClick={close}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={clearing}
                    onClick={() => void clearInbox(close)}
                  >
                    {clearing ? "Clearing…" : "Clear all"}
                  </Button>
                </div>
              </div>
            )}
          </CollectionDialog>
        )}
      </div>
      {readError && (
        <div className="flex flex-wrap items-center justify-between gap-1 px-4 pt-2 text-xs">
          <p role="alert" className="text-foreground-secondary">
            {readError}
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setReadError(undefined)}
          >
            Retry
          </Button>
        </div>
      )}
      <div
        className="min-h-0 overflow-y-auto overscroll-contain px-1 py-1"
        ref={scroller}
        aria-busy={loading}
      >
        {items.length > 0 && (
          <ul aria-label="Recent notifications">
            {items.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        )}
        {loading ? (
          <div className="flex justify-center px-3 py-5">
            <Spinner label="Loading notifications" />
          </div>
        ) : pageError ? (
          <div className="flex flex-col items-center gap-2 px-3 py-5 text-center">
            <p role="alert" className="text-sm text-foreground-secondary">
              {pageError}
            </p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadPage(cursor ?? undefined)}
            >
              Retry
            </Button>
          </div>
        ) : cursor ? (
          <div className="flex justify-center p-2">
            <Button
              ref={sentinel}
              size="sm"
              variant="ghost"
              disabled={clearing}
              onClick={() => void loadPage(cursor)}
            >
              Load more
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-foreground-secondary">
            You’re all caught up.
          </p>
        ) : null}
      </div>
    </>
  );
}

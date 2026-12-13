"use client";

import { Button, buttonVariants, cn, Spinner } from "@townhawll/ui";
import {
  Bookmark,
  Check,
  ChevronDown,
  Eye,
  Flame,
  PackageCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  setGameOwnershipAction,
  setLibraryStatusAction,
} from "@/app/(authenticated)/library/actions";

import {
  getAvailableStatusesForTitle,
  LIBRARY_STATUS_LABELS,
} from "./library-helpers";
import type {
  LibraryEntryState,
  LibraryTitleTrackingProps,
  LibraryTrackingStatus,
} from "./library-types";

export function LibraryTrackingControls({
  initialState,
  isAuthenticated,
  isBackendAvailable,
  isReleased,
  kind,
  loginHref,
  onSaveState,
  titleId,
  titleName,
}: LibraryTitleTrackingProps) {
  const router = useRouter();
  const [prevInitialState, setPrevInitialState] = useState(initialState);
  const [state, setState] = useState<LibraryEntryState>(initialState);
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const menuContainerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (
    prevInitialState.status !== initialState.status ||
    prevInitialState.owned !== initialState.owned
  ) {
    setPrevInitialState(initialState);
    setState(initialState);
  }

  useEffect(() => {
    if (!isMenuOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!menuContainerRef.current?.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen]);

  async function commitState(nextState: LibraryEntryState) {
    if (!isBackendAvailable || isPending) return;
    setErrorMessage(null);
    setIsPending(true);
    const previous = state;
    setState(nextState);

    try {
      if (onSaveState) {
        const saved = await onSaveState(nextState);
        setState(saved);
        return;
      }

      const result =
        nextState.owned !== previous.owned
          ? await setGameOwnershipAction({ titleId, owned: nextState.owned })
          : await setLibraryStatusAction({
              titleId,
              status: nextState.status,
            });
      if (!result.ok) {
        throw new Error(result.error);
      }
      setState({
        allowedStatuses: result.state.allowedStatuses,
        owned: result.state.owned,
        status: result.state.status,
      });
      router.refresh();
    } catch (error) {
      setState(previous);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Could not update library status.",
      );
    } finally {
      setIsPending(false);
    }
  }

  if (!isBackendAvailable) {
    const label =
      kind === "GAME"
        ? "Add to Library"
        : isReleased
          ? "Watched"
          : "High-key interested";

    return (
      <Button
        className="w-full justify-center"
        disabled
        size="md"
        title="Library tracking is not connected yet"
        type="button"
        variant="primary"
      >
        {kind === "GAME" ? (
          <Bookmark aria-hidden="true" className="size-4" />
        ) : isReleased ? (
          <Eye aria-hidden="true" className="size-4" />
        ) : (
          <Flame aria-hidden="true" className="size-4" />
        )}
        <span>{label}</span>
      </Button>
    );
  }

  if (!isAuthenticated) {
    const label =
      kind === "GAME"
        ? "Add to Library"
        : isReleased
          ? "Watched"
          : "High-key interested";

    return (
      <Link
        className={cn(
          buttonVariants({ size: "md", variant: "primary" }),
          "w-full justify-center",
        )}
        href={loginHref}
      >
        {kind === "GAME" ? (
          <Bookmark aria-hidden="true" className="size-4" />
        ) : isReleased ? (
          <Eye aria-hidden="true" className="size-4" />
        ) : (
          <Flame aria-hidden="true" className="size-4" />
        )}
        <span>{label}</span>
      </Link>
    );
  }

  if (kind === "GAME") {
    const gameStatuses = (
      state.allowedStatuses ?? getAvailableStatusesForTitle("GAME", isReleased)
    ).filter((s) => s !== "INTERESTED_IN" && s !== "WATCHED");
    const activeLabel = state.status
      ? LIBRARY_STATUS_LABELS[state.status]
      : "Add to Library";

    return (
      <div className="space-y-2">
        <div className="relative" ref={menuContainerRef}>
          <Button
            aria-expanded={isMenuOpen}
            aria-haspopup="menu"
            aria-label={`Library status for ${titleName}: ${activeLabel}`}
            className="w-full justify-between"
            disabled={isPending}
            onClick={() => setIsMenuOpen((prev) => !prev)}
            ref={triggerRef}
            size="md"
            type="button"
            variant={state.status ? "secondary" : "primary"}
          >
            <span className="flex min-w-0 items-center gap-2">
              {isPending ? (
                <Spinner className="size-4" />
              ) : state.status ? (
                <Check aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <Bookmark aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span className="truncate">{activeLabel}</span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 transition-transform duration-fast",
                isMenuOpen && "rotate-180",
              )}
            />
          </Button>

          {isMenuOpen ? (
            <div
              aria-label="Game tracking status"
              className="absolute right-0 left-0 z-50 mt-1.5 rounded-lg border border-border-default bg-surface-2 p-1 shadow-overlay"
              role="menu"
            >
              {gameStatuses.map((statusOption) => {
                const selected = state.status === statusOption;
                return (
                  <button
                    aria-checked={selected}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors duration-fast",
                      selected
                        ? "bg-surface-3 text-foreground"
                        : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                    )}
                    key={statusOption}
                    onClick={() => {
                      setIsMenuOpen(false);
                      void commitState({
                        ...state,
                        status: selected ? null : statusOption,
                      });
                    }}
                    role="menuitemradio"
                    type="button"
                  >
                    <span>{LIBRARY_STATUS_LABELS[statusOption]}</span>
                    {selected ? (
                      <Check aria-hidden="true" className="size-3.5" />
                    ) : null}
                  </button>
                );
              })}

              {state.status ? (
                <>
                  <div className="my-1 border-t border-border-subtle" />
                  <button
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-foreground-muted transition-colors duration-fast hover:bg-surface-hover hover:text-foreground"
                    onClick={() => {
                      setIsMenuOpen(false);
                      void commitState({ ...state, status: null });
                    }}
                    role="menuitem"
                    type="button"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                    <span>Remove status</span>
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <Button
          aria-pressed={state.owned}
          className={cn(
            "w-full justify-center",
            state.owned && "border-border-strong bg-surface-3 text-foreground",
          )}
          disabled={isPending}
          onClick={() => void commitState({ ...state, owned: !state.owned })}
          size="md"
          type="button"
          variant="secondary"
        >
          {state.owned ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <PackageCheck aria-hidden="true" className="size-4" />
          )}
          <span>{state.owned ? "Owned" : "Mark as Owned"}</span>
        </Button>

        {errorMessage ? (
          <p className="text-xs text-danger" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </div>
    );
  }

  // Movies and Shows (including anime): contextual to C6 allowedStatuses / release state
  const allowedScreen =
    state.allowedStatuses ?? getAvailableStatusesForTitle(kind, isReleased);
  const effectiveReleased =
    allowedScreen.includes("WATCHED") ||
    (!allowedScreen.includes("INTERESTED_IN") && isReleased);
  const targetStatus: LibraryTrackingStatus | null = allowedScreen.includes(
    "WATCHED",
  )
    ? "WATCHED"
    : allowedScreen.includes("INTERESTED_IN")
      ? "INTERESTED_IN"
      : null;
  const isTargetSelected =
    targetStatus !== null && state.status === targetStatus;
  const hasLegacyInterestedOnReleased =
    effectiveReleased && state.status === "INTERESTED_IN";
  const buttonLabel = effectiveReleased
    ? isTargetSelected
      ? "Watched"
      : "Mark as Watched"
    : isTargetSelected
      ? "Interested"
      : "High-key interested";

  return (
    <div className="space-y-2">
      <Button
        aria-pressed={isTargetSelected}
        className={cn(
          "w-full justify-center",
          !effectiveReleased &&
            isTargetSelected &&
            "border-orange-400/30 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25",
        )}
        disabled={isPending || targetStatus === null}
        onClick={() =>
          void commitState({
            owned: false,
            status: isTargetSelected ? null : targetStatus,
          })
        }
        size="md"
        type="button"
        variant={isTargetSelected ? "secondary" : "primary"}
      >
        {isPending ? (
          <Spinner className="size-4" />
        ) : effectiveReleased ? (
          isTargetSelected ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Eye aria-hidden="true" className="size-4" />
          )
        ) : isTargetSelected ? (
          <Check aria-hidden="true" className="size-4" />
        ) : (
          <Flame aria-hidden="true" className="size-4" />
        )}
        <span>{buttonLabel}</span>
      </Button>

      {hasLegacyInterestedOnReleased ? (
        <button
          className="w-full cursor-pointer text-center text-xs text-foreground-muted underline-offset-2 hover:text-foreground hover:underline"
          disabled={isPending}
          onClick={() => void commitState({ owned: false, status: null })}
          type="button"
        >
          Remove Interested In status
        </button>
      ) : null}

      {errorMessage ? (
        <p className="text-xs text-danger" role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}

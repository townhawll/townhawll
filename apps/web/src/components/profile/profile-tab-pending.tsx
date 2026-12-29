"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useState,
  useTransition,
  type MouseEvent,
  type ReactNode,
} from "react";

import { CatalogueGridSkeleton } from "@/components/catalogue";

export type ProfileTabKey = "ratings" | "reviews" | "library" | "collections";

interface ProfileTabPendingContextValue {
  activeTab: ProfileTabKey;
  isSwitching: boolean;
  navigateTab: (
    event: MouseEvent<HTMLAnchorElement>,
    tab: ProfileTabKey,
    href: string,
  ) => void;
}

const ProfileTabPendingContext =
  createContext<ProfileTabPendingContextValue | null>(null);

export function ProfileTabPendingProvider({
  serverTab,
  children,
}: {
  serverTab: ProfileTabKey;
  children: ReactNode;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingTab, setPendingTab] = useState<ProfileTabKey | null>(null);

  const isSwitching = isPending && pendingTab !== null;
  const activeTab = isSwitching ? pendingTab : serverTab;

  function navigateTab(
    event: MouseEvent<HTMLAnchorElement>,
    tab: ProfileTabKey,
    href: string,
  ) {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    event.preventDefault();
    setPendingTab(tab);
    startTransition(() => {
      router.push(href, { scroll: false });
    });
  }

  return (
    <ProfileTabPendingContext.Provider
      value={{ activeTab, isSwitching, navigateTab }}
    >
      {children}
    </ProfileTabPendingContext.Provider>
  );
}

export function useProfileTabPending() {
  return useContext(ProfileTabPendingContext);
}

export function ProfileTabLink({
  tab,
  href,
  label,
  serverActive,
}: {
  tab: ProfileTabKey;
  href: string;
  label: string;
  serverActive: boolean;
}) {
  const ctx = useProfileTabPending();
  const active = ctx ? ctx.activeTab === tab : serverActive;
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "border-b border-accent py-3 text-sm font-semibold text-foreground"
          : "border-b border-transparent py-3 text-sm text-foreground-secondary hover:text-foreground"
      }
      href={href}
      onClick={(event) => ctx?.navigateTab(event, tab, href)}
      scroll={false}
    >
      {label}
    </Link>
  );
}

export function ProfileTabContentSlot({ children }: { children: ReactNode }) {
  const ctx = useProfileTabPending();
  if (ctx?.isSwitching) {
    return <ProfileTabSkeleton tab={ctx.activeTab} />;
  }
  return <>{children}</>;
}

export function ProfileTabSkeleton({ tab }: { tab: ProfileTabKey }) {
  if (tab === "reviews") {
    return (
      <section aria-label="Loading reviews" className="py-5" role="status">
        <span className="sr-only">Loading reviews</span>
        <div aria-hidden="true" className="divide-y divide-border-subtle">
          {[1, 2, 3].map((row) => (
            <div
              className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-3 py-5 first:pt-0 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-5"
              key={row}
            >
              <div className="aspect-[2/3] w-full rounded-md bg-surface-2" />
              <div className="space-y-2.5 pt-1">
                <div className="h-5 w-48 max-w-full rounded bg-surface-2" />
                <div className="h-3.5 w-32 rounded bg-surface-2" />
                <div className="h-4 w-full rounded bg-surface-2" />
                <div className="h-4 w-5/6 rounded bg-surface-2" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={`Loading ${tab}`}
      className="space-y-5 py-5"
      role="status"
    >
      <span className="sr-only">Loading {tab}</span>
      <div aria-hidden="true" className="space-y-5">
        {tab !== "collections" && (
          <div className="flex flex-wrap gap-2">
            <div className="h-8 w-28 rounded-sm bg-surface-2" />
            <div className="h-8 w-32 rounded-sm bg-surface-2" />
          </div>
        )}
        <CatalogueGridSkeleton count={5} />
      </div>
    </section>
  );
}

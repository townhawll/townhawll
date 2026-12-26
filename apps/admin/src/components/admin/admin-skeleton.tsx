import type { ReactNode } from "react";
import { cn } from "@townhawll/ui";

export function AdminLoading({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className} role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-5 motion-safe:animate-pulse">
        {children}
      </div>
    </div>
  );
}

export function SkeletonBlock({ className }: { className: string }) {
  return <div className={cn("rounded bg-surface-2", className)} />;
}

export function SkeletonHeading({ back = false }: { back?: boolean }) {
  return (
    <div className="space-y-2">
      {back && <SkeletonBlock className="mb-4 h-4 w-28" />}
      <SkeletonBlock className="h-8 w-3/5 max-w-72" />
      <SkeletonBlock className="h-4 w-4/5 max-w-96" />
    </div>
  );
}

export function SkeletonField({ className }: { className?: string }) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <SkeletonBlock className="h-4 w-3/5 max-w-24" />
      <SkeletonBlock className="h-9 w-full" />
    </div>
  );
}

export function SkeletonPanel({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "space-y-3 rounded-lg border border-border-default bg-surface-1 p-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SkeletonTabs({ count }: { count: number }) {
  return (
    <div className="flex flex-wrap gap-3 border-b border-border-subtle pb-2">
      {Array.from({ length: count }, (_, index) => (
        <SkeletonBlock className="h-8 w-20" key={index} />
      ))}
    </div>
  );
}

export function SkeletonRows({
  cells,
  rows = 4,
  header = false,
}: {
  cells: readonly string[];
  rows?: number;
  header?: boolean;
}) {
  return (
    <div className="divide-y divide-border-default overflow-hidden rounded-lg border border-border-default">
      {Array.from({ length: rows + Number(header) }, (_, index) => (
        <div
          className={cn(
            "flex items-center gap-4 px-4",
            header && index === 0 ? "bg-surface-1 py-3" : "py-4",
          )}
          key={index}
        >
          {cells.map((cell, column) => (
            <SkeletonBlock className={cn("h-4", cell)} key={column} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonDetails({ count }: { count: number }) {
  return (
    <SkeletonPanel className="grid gap-4 space-y-0 sm:grid-cols-2">
      {Array.from({ length: count }, (_, index) => (
        <div className="space-y-1.5" key={index}>
          <SkeletonBlock className="h-3 w-20" />
          <SkeletonBlock className="h-4 w-3/4 max-w-44" />
        </div>
      ))}
    </SkeletonPanel>
  );
}

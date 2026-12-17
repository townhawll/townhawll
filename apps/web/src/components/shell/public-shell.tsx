import { cn } from "@townhawll/ui";
import { Suspense } from "react";

import { getPublicNavUser } from "@/lib/public-nav-user";
import { PUBLIC_CONTAINER_CLASS } from "./public-layout";
import { PublicMobileBottomNav } from "./public-mobile-bottom-nav";
import { PublicTopNav } from "./public-top-nav";

export function PublicShell({
  children,
  containerClassName,
  fullWidth = false,
}: Readonly<{
  children: React.ReactNode;
  containerClassName?: string;
  fullWidth?: boolean;
}>) {
  const resolvedContainerClass = fullWidth
    ? "w-full"
    : (containerClassName ?? PUBLIC_CONTAINER_CLASS);

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-background text-foreground">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-foreground"
        href="#main-content"
      >
        Skip to content
      </a>

      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="h-14 border-b border-border-subtle md:h-16"
          />
        }
      >
        <TopNavigation containerClassName={resolvedContainerClass} />
      </Suspense>

      <main
        className={cn(
          "flex-1 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:py-8",
          resolvedContainerClass,
        )}
        id="main-content"
      >
        {children}
      </main>

      <Suspense>
        <MobileNavigation />
      </Suspense>
    </div>
  );
}

async function TopNavigation({
  containerClassName,
}: {
  containerClassName: string;
}) {
  return (
    <PublicTopNav
      containerClassName={containerClassName}
      user={await getPublicNavUser()}
    />
  );
}

async function MobileNavigation() {
  return <PublicMobileBottomNav user={await getPublicNavUser()} />;
}

import { cn } from "@townhawll/ui";

import { getPublicNavUser } from "@/lib/public-nav-user";
import { PUBLIC_CONTAINER_CLASS } from "./public-layout";
import { PublicMobileBottomNav } from "./public-mobile-bottom-nav";
import { PublicTopNav } from "./public-top-nav";

export async function PublicShell({
  children,
  containerClassName,
  fullWidth = false,
}: Readonly<{
  children: React.ReactNode;
  containerClassName?: string;
  fullWidth?: boolean;
}>) {
  const user = await getPublicNavUser();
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

      <PublicTopNav containerClassName={resolvedContainerClass} user={user} />

      <main
        className={cn(
          "flex-1 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:py-8",
          resolvedContainerClass,
        )}
        id="main-content"
      >
        {children}
      </main>

      <PublicMobileBottomNav user={user} />
    </div>
  );
}

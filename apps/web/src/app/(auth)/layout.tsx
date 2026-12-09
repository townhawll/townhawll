import Link from "next/link";

import { TownHawllLogo } from "@/components/brand/townhawll-logo";

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className="mx-auto flex min-h-screen w-[min(100%-2rem,28rem)] flex-col justify-center py-12">
      <Link
        aria-label="TownHawll home"
        className="mb-8 inline-flex w-fit rounded-sm"
        href="/"
      >
        <TownHawllLogo
          className="h-6 w-auto"
          decorative
          priority
          variant="full"
        />
      </Link>
      <section className="rounded-xl border border-border-default bg-surface-1 p-6 shadow-overlay sm:p-8">
        {children}
      </section>
    </main>
  );
}

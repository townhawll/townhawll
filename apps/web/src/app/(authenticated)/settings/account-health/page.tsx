import { readMyAccountHealth } from "@townhawll/auth/account-health";
import { AccountUnavailableError } from "@townhawll/auth/guards";
import { db } from "@townhawll/db";
import { ChevronDown } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import {
  HealthActionList,
  StandingNotice,
} from "@/components/account-health/health-summary";
import { CollectionPagination } from "@/components/collections/collection-list-layout";
import {
  getCurrentSession,
  requireCurrentVerifiedUser,
} from "@/lib/current-user";

const path = "/settings/account-health";
export const metadata: Metadata = {
  title: "Account Health — TownHawll",
  robots: { index: false, follow: false },
};

const questions = [
  [
    "What is Account Health?",
    "It shows your current account standing, active restrictions, and moderation history for your account and content.",
  ],
  [
    "What can result in moderation action?",
    "Moderators can review reports about spam, harassment, hate speech, inappropriate content, impersonation, and unmarked spoilers. They can take action after reviewing the context.",
  ],
  [
    "What happens when I receive a warning?",
    "A warning is recorded in your history and does not change which features you can use.",
  ],
  [
    "How do temporary restrictions work?",
    "You can still sign in and browse, track titles in your library, and manage blocks. Changes such as posting or editing reviews, rating titles, changing collections, and submitting reports may be unavailable until the restriction ends.",
  ],
  [
    "What is the difference between temporary and permanent suspensions?",
    "Both block sign-in and authenticated activity. A temporary suspension has a scheduled end. A permanent suspension remains active until authorized staff revoke it.",
  ],
  [
    "What happens when an enforcement action expires?",
    "The expired action stops applying and stays in your history. Any other active restrictions or suspensions still apply.",
  ],
  [
    "How can I maintain good account standing?",
    "Treat members respectfully, mark spoilers, and avoid spam, harassment, and impersonation. Use reporting to flag issues for moderators.",
  ],
] as const;

export default async function AccountHealthPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const session = await getCurrentSession();
  await requireCurrentVerifiedUser(path);
  const query = (await searchParams).page;
  const page =
    typeof query === "string" && /^\d{1,6}$/.test(query)
      ? Math.max(1, Math.min(100_000, Number(query)))
      : 1;
  const health = await readMyAccountHealth(db, session, page).catch(
    (error: unknown) => {
      if (error instanceof AccountUnavailableError)
        redirect("/suspension-status");
      return null;
    },
  );
  return (
    <div className="space-y-7 py-5 sm:py-7">
      <h1 className="text-3xl font-semibold tracking-tight">Account Health</h1>
      {health ? (
        <>
          <StandingNotice
            standing={health.standing}
            scheduled={health.active.length > 0}
          />
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Active enforcement</h2>
            <HealthActionList
              actions={health.active}
              empty={
                health.standing === "restricted"
                  ? "No scheduled restriction details are available."
                  : "No active restrictions or suspensions."
              }
            />
          </section>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Moderation history</h2>
            <HealthActionList
              actions={health.history}
              empty="No moderation actions on record."
            />
            <CollectionPagination
              base={path}
              query={{}}
              label="Moderation history pages"
              {...health}
            />
          </section>
        </>
      ) : (
        <p role="alert" className="text-sm text-foreground-secondary">
          Could not load your account standing.{" "}
          <Link href={path} className="underline">
            Try again
          </Link>
          .
        </p>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Frequently asked questions</h2>
        <div className="divide-y divide-border-subtle border-y border-border-subtle">
          {questions.map(([question, answer]) => (
            <details key={question} className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                {question}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 text-foreground-secondary group-open:rotate-180"
                />
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-foreground-secondary">
                {answer}
              </p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

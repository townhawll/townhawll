import { listBlockedUsers } from "@townhawll/auth/user-blocking";
import { db } from "@townhawll/db";
import { Avatar } from "@townhawll/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { CollectionPagination } from "@/components/collections/collection-list-layout";
import { UserBlockDialog } from "@/components/profile/user-block-dialog";
import {
  getCurrentSession,
  requireCurrentOnboardedUser,
} from "@/lib/current-user";

const path = "/settings/blocked-accounts";
export const metadata: Metadata = {
  title: "Blocked accounts — TownHawll",
  robots: { index: false, follow: false },
};

export default async function BlockedAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; updated?: string }>;
}) {
  await requireCurrentOnboardedUser(path);
  const { page, updated } = await searchParams;
  const currentPage =
    typeof page === "string" && /^\d{1,6}$/.test(page)
      ? Math.max(1, Math.min(100_000, Number(page)))
      : 1;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 py-4">
      <Link
        href="/settings/profile"
        className="text-sm font-medium hover:underline"
      >
        Back to profile settings
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">
        Blocked accounts
      </h1>
      {updated === "blocked" || updated === "unblocked" ? (
        <p role="status" className="text-sm text-foreground-secondary">
          {updated === "blocked" ? "Account blocked." : "Account unblocked."}
        </p>
      ) : null}
      <Suspense
        key={currentPage}
        fallback={
          <p role="status" className="text-sm text-foreground-secondary">
            Loading blocked accounts…
          </p>
        }
      >
        <BlockedAccountsList page={currentPage} />
      </Suspense>
    </div>
  );
}

async function BlockedAccountsList({ page }: { page: number }) {
  const session = await getCurrentSession();
  const result = await listBlockedUsers(db, session, { page }).catch(
    () => null,
  );
  if (!result)
    return (
      <p role="alert" className="text-sm text-foreground-secondary">
        Could not load blocked accounts.{" "}
        <Link href={path} className="underline">
          Try again
        </Link>
        .
      </p>
    );
  if (page > Math.max(1, Math.ceil(result.total / result.pageSize)))
    redirect(path);
  if (!result.total)
    return (
      <p className="border-t border-border-subtle py-5 text-sm text-foreground-secondary">
        You haven’t blocked any accounts.
      </p>
    );

  return (
    <>
      <ul className="divide-y divide-border-subtle border-y border-border-subtle">
        {result.items.map(({ userId, displayName, username, avatarUrl }) => (
          <li key={userId} className="flex items-center gap-3 py-3">
            <Avatar
              alt=""
              src={avatarUrl}
              fallback={displayName}
              className="size-10 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{displayName}</p>
              {username && (
                <p className="truncate text-xs text-foreground-secondary">
                  @{username}
                </p>
              )}
            </div>
            <UserBlockDialog {...{ userId, displayName }} unblock />
          </li>
        ))}
      </ul>
      <CollectionPagination base={path} query={{}} {...result} />
    </>
  );
}

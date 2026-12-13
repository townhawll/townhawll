"use client";

import { Avatar, Button, buttonVariants } from "@townhawll/ui";
import Link from "next/link";
import { useEffect, useOptimistic, useState, useTransition } from "react";

import { CommunityFeedback } from "@/components/account-health/community-feedback";
import { CollectionDialog } from "@/components/collections/collection-dialog";
import {
  changeUserFollowAction,
  getProfileFollowsAction,
} from "@/lib/user-follow-actions";

type Viewer = { userId: string } | { signInHref: string };

export function FollowButton({
  userId,
  following,
  viewer,
  onUnfollow,
}: {
  userId: string;
  following: boolean;
  viewer: Viewer;
  onUnfollow?: (() => void) | undefined;
}) {
  const [confirmed, setConfirmed] = useState(following);
  const [current, setOptimistic] = useOptimistic(confirmed);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();

  if ("signInHref" in viewer)
    return (
      <Link href={viewer.signInHref} className={buttonVariants({ size: "sm" })}>
        Follow
      </Link>
    );
  if (userId === viewer.userId) return null;

  return (
    <div className="grid justify-items-start gap-1">
      <Button
        size="sm"
        variant={current ? "secondary" : "primary"}
        aria-pressed={current}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(undefined);
            const enabled = !current;
            setOptimistic(enabled);
            try {
              const result = await changeUserFollowAction(userId, enabled);
              if (result.ok) {
                setConfirmed(result.following);
                if (!result.following) onUnfollow?.();
              } else setError(result.error);
            } catch {
              setError("Could not update this follow. Try again.");
            }
          })
        }
      >
        {current ? "Following" : "Follow"}
      </Button>
      {error && (
        <p role="alert" className="max-w-56 text-xs text-foreground-secondary">
          <CommunityFeedback message={error} />
        </p>
      )}
    </div>
  );
}

type Direction = "followers" | "following";
type FollowResult = Extract<
  Awaited<ReturnType<typeof getProfileFollowsAction>>,
  { ok: true }
>["result"];

export function FollowListDialog({
  userId,
  direction,
  count,
  viewer,
}: {
  userId: string;
  direction: Direction;
  count: number;
  viewer: Viewer;
}) {
  const label = direction === "followers" ? "Followers" : "Following";
  return (
    <CollectionDialog
      title={label}
      variant="ghost"
      trigger={
        <>
          <span className="font-semibold tabular-nums">
            {count.toLocaleString("en")}
          </span>{" "}
          {direction === "followers" && count === 1 ? "Follower" : label}
        </>
      }
    >
      {(close) => (
        <FollowList
          userId={userId}
          direction={direction}
          viewer={viewer}
          close={close}
        />
      )}
    </CollectionDialog>
  );
}

function FollowList({
  userId,
  direction,
  viewer,
  close,
}: {
  userId: string;
  direction: Direction;
  viewer: Viewer;
  close: () => void;
}) {
  const [data, setData] = useState<FollowResult>();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const ownFollowing =
    direction === "following" && "userId" in viewer && viewer.userId === userId;
  useEffect(() => {
    let active = true;
    void getProfileFollowsAction({ userId, direction })
      .then((response) => {
        if (!active) return;
        if (response.ok) setData(response.result);
        else setError(response.error);
      })
      .catch(() => {
        if (active) setError("Could not load this list. Try again.");
      });
    return () => {
      active = false;
    };
  }, [direction, userId]);

  function load(page: number) {
    setError(undefined);
    start(async () => {
      try {
        const response = await getProfileFollowsAction({
          userId,
          direction,
          page,
        });
        if (response.ok) {
          setData((previous) => {
            const rows = page === 1 ? [] : (previous?.items ?? []);
            const existing = new Set(rows.map((row) => row.userId));
            return {
              ...response.result,
              items: [
                ...rows,
                ...response.result.items.filter(
                  (row) => !existing.has(row.userId),
                ),
              ],
            };
          });
        } else {
          setError(response.error);
          setData(undefined);
        }
      } catch {
        setError("Could not load this list. Try again.");
      }
    });
  }

  return (
    <div className="space-y-3" aria-busy={pending}>
      {!data && !error && (
        <p role="status" className="text-sm text-foreground-secondary">
          Loading profiles…
        </p>
      )}
      {data?.items.length === 0 && (
        <p className="text-sm text-foreground-secondary">
          {direction === "followers"
            ? "No followers to show."
            : "No followed profiles to show."}
        </p>
      )}
      {!!data?.items.length && (
        <ul className="divide-y divide-border-subtle">
          {data.items.map((row) => (
            <li
              key={row.userId}
              className="flex items-start justify-between gap-3 py-2.5"
            >
              <Link
                href={`/u/${encodeURIComponent(row.username)}`}
                onNavigate={close}
                className="flex min-w-0 items-center gap-3 rounded-sm hover:underline"
              >
                <Avatar
                  alt=""
                  fallback={row.displayName}
                  src={row.avatarUrl}
                  className="size-9 shrink-0"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {row.displayName}
                  </span>
                  <span className="block truncate text-xs text-foreground-secondary">
                    @{row.username}
                  </span>
                </span>
              </Link>
              <FollowButton
                userId={row.userId}
                following={row.viewerFollowing}
                viewer={viewer}
                onUnfollow={ownFollowing ? () => load(1) : undefined}
              />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-foreground-secondary">
          {error}
        </p>
      )}
      {(data?.nextPage || error) && (
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => load(data?.nextPage ?? 1)}
        >
          {pending ? "Loading…" : error ? "Try again" : "Load more"}
        </Button>
      )}
    </div>
  );
}

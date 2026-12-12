"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import { Button, buttonVariants } from "@townhawll/ui";
import { Bookmark, Heart, Share2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import {
  toggleCollectionBookmarkAction,
  toggleCollectionLikeAction,
} from "@/lib/collection-actions";
import { collectionHref, type CollectionVisibility } from "@/lib/collection-ui";

export function CollectionActivityButtons({
  id,
  slug,
  name,
  visibility,
  liked,
  bookmarked,
  likeCount,
  signedIn,
  owner,
}: {
  id: string;
  slug: string;
  name: string;
  visibility: CollectionVisibility;
  liked: boolean;
  bookmarked: boolean;
  likeCount: number;
  signedIn: boolean;
  owner: boolean;
}) {
  const [optimistic, setOptimistic] = useState<{
    liked: boolean;
    bookmarked: boolean;
    likeCount: number;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(
    null,
  );
  const current = optimistic ?? { liked, bookmarked, likeCount };
  const path = collectionHref(slug);
  const loginHref = `/login?callbackUrl=${encodeURIComponent(path)}`;

  async function change(kind: "like" | "bookmark") {
    if (pending) return;
    const before = current;
    const enabled = kind === "like" ? !before.liked : !before.bookmarked;
    setNotice(null);
    setPending(true);
    setOptimistic(
      kind === "like"
        ? {
            ...before,
            liked: enabled,
            likeCount: Math.max(0, before.likeCount + (enabled ? 1 : -1)),
          }
        : { ...before, bookmarked: enabled },
    );
    try {
      const response =
        kind === "like"
          ? await toggleCollectionLikeAction(id, enabled)
          : await toggleCollectionBookmarkAction(id, enabled);
      if (!response.ok) throw new Error(response.error);
      setOptimistic({ ...before, ...response.data });
    } catch (error) {
      setOptimistic(before);
      setNotice({
        error: true,
        text:
          error instanceof Error
            ? error.message
            : "Could not update this collection.",
      });
    } finally {
      setPending(false);
    }
  }

  async function share() {
    if (visibility === "PRIVATE") return;
    setNotice(null);
    const url = new URL(path, window.location.origin).href;
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: name, url });
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError")
            return;
        }
      }
      await navigator.clipboard.writeText(url);
      setNotice({ error: false, text: "Link copied." });
    } catch {
      setNotice({
        error: true,
        text: "Could not copy the link. You can copy the URL from your browser.",
      });
    }
  }

  const likeContent = (
    <>
      <Heart
        aria-hidden="true"
        className={current.liked ? "size-4 fill-current" : "size-4"}
      />
      <span>
        {current.likeCount} {current.likeCount === 1 ? "like" : "likes"}
      </span>
    </>
  );
  const saveContent = (
    <>
      <Bookmark
        aria-hidden="true"
        className={current.bookmarked ? "size-4 fill-current" : "size-4"}
      />
      <span>{current.bookmarked ? "Saved" : "Save"}</span>
    </>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {owner ? (
          <span className="inline-flex items-center gap-2 px-1 text-sm text-foreground-secondary">
            {likeContent}
          </span>
        ) : signedIn ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              aria-label={
                current.liked ? "Unlike collection" : "Like collection"
              }
              aria-pressed={current.liked}
              disabled={pending}
              onClick={() => {
                void change("like");
              }}
            >
              {likeContent}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label={
                current.bookmarked
                  ? "Unbookmark collection"
                  : "Bookmark collection"
              }
              aria-pressed={current.bookmarked}
              disabled={pending}
              onClick={() => {
                void change("bookmark");
              }}
            >
              {saveContent}
            </Button>
          </>
        ) : (
          <>
            <Link
              href={loginHref}
              aria-label="Sign in to like collection"
              className={buttonVariants({ size: "sm", variant: "secondary" })}
            >
              {likeContent}
            </Link>
            <Link
              href={loginHref}
              aria-label="Sign in to bookmark collection"
              className={buttonVariants({ size: "sm", variant: "secondary" })}
            >
              {saveContent}
            </Link>
          </>
        )}
        {visibility !== "PRIVATE" && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void share();
            }}
          >
            <Share2 className="size-4" aria-hidden="true" />
            Share
          </Button>
        )}
      </div>
      {notice && (
        <p
          role={notice.error ? "alert" : "status"}
          className={
            notice.error
              ? "text-xs text-danger"
              : "text-xs text-foreground-secondary"
          }
        >
          <CommunityFeedback message={notice.text} />
        </p>
      )}
    </div>
  );
}

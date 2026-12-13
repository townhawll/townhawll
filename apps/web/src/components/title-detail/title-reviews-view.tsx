"use client";

import { CommunityFeedback } from "@/components/account-health/community-feedback";

import type { TitleReviewPage } from "@townhawll/content/title-reviews";
import {
  Avatar,
  Button,
  Checkbox,
  Select,
  buttonVariants,
} from "@townhawll/ui";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";

import {
  deleteTitleReviewAction,
  editTitleReviewAction,
  postTitleReviewAction,
} from "@/lib/title-review-actions";
import { SectionBlock } from "./section-block";
import { ReviewRatingBadge, TitleReviewRow } from "./title-review-row";

const sortOptions = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "most-helpful", label: "Most Liked" },
] as const;

export function TitleReviewsView({
  reviews,
  titleId,
  seasonId,
  now,
  textLimit,
  canWrite,
  canDelete,
  restricted,
  releasePending,
  signInHref,
  verifyHref,
  onboardingHref,
}: {
  reviews: TitleReviewPage;
  titleId: string;
  seasonId?: string | undefined;
  now: number;
  textLimit: number;
  canWrite: boolean;
  canDelete: boolean;
  restricted?: boolean;
  releasePending?: boolean;
  signInHref?: string | undefined;
  verifyHref?: string | undefined;
  onboardingHref?: string | undefined;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const composer = useRef<HTMLDivElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, startMutation] = useTransition();
  const [loading, navigate] = useTransition();
  const { ownReview, viewer } = reviews;
  const showComposer = canWrite && (!ownReview || editing);

  function beginEdit() {
    if (!canWrite || !ownReview || pending) return;
    setText(ownReview.text);
    setSpoiler(ownReview.spoiler);
    setEditing(true);
    setError(null);
    composer.current?.scrollIntoView({ block: "nearest" });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || pending || !text.trim() || text.length > textLimit) return;
    setError(null);
    setNotice("");
    const input = { titleId, seasonId, text, spoiler };
    startMutation(async () => {
      try {
        const result = editing
          ? await editTitleReviewAction(input)
          : await postTitleReviewAction(input);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setNotice(editing ? "Review updated." : "Review posted.");
        setEditing(false);
        setText("");
        setSpoiler(false);
      } catch {
        setError("Could not save this review. Please try again.");
      }
    });
  }

  function requestRemoval() {
    if (!canDelete || pending) return;
    setDeleteError(null);
    deleteDialog.current?.showModal();
  }

  function remove() {
    if (!canDelete || pending) return;
    setDeleteError(null);
    setNotice("");
    startMutation(async () => {
      try {
        const result = await deleteTitleReviewAction(titleId, seasonId);
        if (!result.ok) {
          setDeleteError(result.error);
          return;
        }
        setNotice("Review deleted.");
        setEditing(false);
        setText("");
        setSpoiler(false);
        deleteDialog.current?.close();
      } catch {
        setDeleteError("Could not delete this review. Please try again.");
      }
    });
  }

  function updateFilters(
    sort: TitleReviewPage["sort"],
    showSpoilers: boolean,
    page: number,
  ) {
    const next = new URLSearchParams(params);
    for (const [key, value] of [
      ["reviewSort", sort === "newest" ? "" : sort],
      ["reviewSpoilers", showSpoilers ? "1" : ""],
      ["reviewPage", page > 1 ? String(page) : ""],
    ] as const) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    navigate(() =>
      router.replace(`${pathname}${query ? `?${query}` : ""}#title-reviews`, {
        scroll: false,
      }),
    );
  }

  return (
    <div
      className="scroll-mt-24 space-y-6 border-t border-border-subtle pt-5 text-sm"
      id="title-reviews"
    >
      <div className="space-y-2.5" ref={composer}>
        {canWrite && viewer ? (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <Avatar
                alt=""
                className="size-8 rounded-full text-3xl"
                fallback={viewer.username}
                src={viewer.avatarUrl}
              />
              <span className="min-w-0 truncate text-sm font-semibold">
                @{viewer.username}
              </span>
              <ReviewRatingBadge rating={viewer.rating} />
              {ownReview && !editing && (
                <Button
                  className="ml-auto"
                  disabled={pending}
                  onClick={beginEdit}
                  size="sm"
                  variant="secondary"
                >
                  Edit your review
                </Button>
              )}
            </div>
            {showComposer && (
              <form className="space-y-3" onSubmit={save}>
                <label
                  className="block cursor-text border-b border-border-strong pb-2 focus-within:border-foreground-secondary"
                  htmlFor="title-review-text"
                >
                  <span className="sr-only" id="title-review-label">
                    {editing ? "Edit your review" : "Write your review"}
                  </span>
                  <textarea
                    aria-describedby="title-review-character-count"
                    aria-labelledby="title-review-label"
                    className="block field-sizing-content max-h-[min(50dvh,24rem)] min-h-10 w-full resize-none overflow-y-auto border-0 bg-transparent px-1 py-1.5 text-foreground placeholder:text-foreground-muted focus:outline-none! [scrollbar-width:thin]"
                    disabled={pending}
                    id="title-review-text"
                    maxLength={textLimit}
                    onChange={(event) => setText(event.target.value)}
                    placeholder="Write your review…"
                    required
                    rows={2}
                    value={text}
                  />
                  <span
                    className="mt-1 block px-1 text-right text-[11px] text-foreground-muted tabular-nums"
                    id="title-review-character-count"
                  >
                    {text.length.toLocaleString("en")}/
                    {textLimit.toLocaleString("en")}
                    <span className="sr-only"> characters used</span>
                  </span>
                </label>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-foreground-secondary">
                    <Checkbox
                      checked={spoiler}
                      disabled={pending}
                      onCheckedChange={(checked) =>
                        setSpoiler(checked === true)
                      }
                    />
                    Contains spoilers
                  </label>
                  <div className="ml-auto flex items-center gap-2">
                    {editing && (
                      <Button
                        disabled={pending}
                        onClick={() => {
                          setEditing(false);
                          setError(null);
                        }}
                        size="sm"
                        variant="ghost"
                      >
                        Cancel
                      </Button>
                    )}
                    <Button
                      disabled={pending || !text.trim()}
                      size="sm"
                      type="submit"
                    >
                      {pending
                        ? "Saving…"
                        : editing
                          ? "Save changes"
                          : "Post Review"}
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {releasePending ? (
              <p className="text-sm text-foreground-secondary">
                Reviews open when this title is released.
              </p>
            ) : signInHref || verifyHref || onboardingHref ? (
              <Link
                className={buttonVariants({ size: "sm", variant: "secondary" })}
                href={signInHref ?? verifyHref ?? onboardingHref!}
              >
                {signInHref
                  ? "Sign in to write a review"
                  : verifyHref
                    ? "Verify your email to write a review"
                    : "Finish your profile to write a review"}
              </Link>
            ) : (
              <p className="text-sm text-foreground-secondary">
                {restricted ? (
                  <CommunityFeedback />
                ) : (
                  "Your account can’t write reviews."
                )}
              </p>
            )}
            {canDelete && ownReview && (
              <Button
                disabled={pending}
                onClick={requestRemoval}
                size="sm"
                variant="ghost"
              >
                Delete your review
              </Button>
            )}
          </div>
        )}
        {notice && (
          <p className="text-xs text-foreground-secondary" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="text-sm text-danger" role="alert">
            <CommunityFeedback message={error} />
          </p>
        )}
      </div>

      <SectionBlock
        heading={`User Reviews (${reviews.total.toLocaleString("en")})`}
        headingId="title-user-reviews"
      >
        {reviews.total > 0 ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
              <Select
                aria-label="Sort reviews"
                className="w-36"
                disabled={loading}
                onValueChange={(sort) =>
                  updateFilters(sort, reviews.showSpoilers, 1)
                }
                options={sortOptions}
                value={reviews.sort}
              />
              <label className="flex cursor-pointer items-center gap-2 text-foreground-secondary">
                <Checkbox
                  checked={reviews.showSpoilers}
                  disabled={loading}
                  onCheckedChange={(checked) =>
                    updateFilters(reviews.sort, checked === true, 1)
                  }
                />
                Show Spoilers
              </label>
              {loading && (
                <span className="text-foreground-secondary" role="status">
                  Loading reviews…
                </span>
              )}
            </div>
            <div aria-busy={loading} className="divide-y divide-border-subtle">
              {reviews.items.map((review) => (
                <TitleReviewRow
                  key={`${review.id}:${review.updatedAt}:${reviews.showSpoilers}`}
                  now={now}
                  onDelete={
                    review.isOwn && canDelete ? requestRemoval : undefined
                  }
                  onEdit={review.isOwn && canWrite ? beginEdit : undefined}
                  review={review}
                  signInHref={signInHref}
                  titleId={titleId}
                />
              ))}
            </div>
            {reviews.pageCount > 1 && (
              <nav
                aria-label="Review pages"
                className="flex items-center gap-2 text-xs"
              >
                <Button
                  disabled={loading || reviews.page === 1}
                  onClick={() =>
                    updateFilters(
                      reviews.sort,
                      reviews.showSpoilers,
                      reviews.page - 1,
                    )
                  }
                  size="sm"
                  variant="secondary"
                >
                  Previous
                </Button>
                <span className="text-foreground-secondary">
                  Page {reviews.page} of {reviews.pageCount}
                </span>
                <Button
                  disabled={loading || reviews.page === reviews.pageCount}
                  onClick={() =>
                    updateFilters(
                      reviews.sort,
                      reviews.showSpoilers,
                      reviews.page + 1,
                    )
                  }
                  size="sm"
                  variant="secondary"
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        ) : (
          <p className="text-sm text-foreground-secondary">No reviews yet.</p>
        )}
      </SectionBlock>

      <dialog
        aria-describedby="delete-review-description"
        aria-labelledby="delete-review-heading"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-border-default bg-surface-1 p-5 text-sm text-foreground backdrop:bg-black/75"
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        ref={deleteDialog}
        role="alertdialog"
      >
        <h2 className="text-base font-semibold" id="delete-review-heading">
          Delete your review?
        </h2>
        <p
          className="mt-2 text-foreground-secondary"
          id="delete-review-description"
        >
          This permanently removes your review. Your rating will stay.
        </p>
        {deleteError && (
          <p className="mt-3 text-danger" role="alert">
            <CommunityFeedback message={deleteError} />
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2 text-xs">
          <Button
            disabled={pending}
            onClick={() => deleteDialog.current?.close()}
            size="sm"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            disabled={pending}
            onClick={remove}
            size="sm"
            variant="destructive"
          >
            {pending ? "Deleting…" : "Delete review"}
          </Button>
        </div>
      </dialog>
    </div>
  );
}

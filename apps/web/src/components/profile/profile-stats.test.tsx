import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { FollowListDialog } from "./profile-follows";
import { ProfileStats } from "./profile-stats";
import { ProfileTabSkeleton } from "./profile-tab-pending";

vi.mock("@/lib/user-follow-actions", () => ({
  changeUserFollowAction: vi.fn(),
  getProfileFollowsAction: vi.fn(),
}));

describe("ProfileStats", () => {
  it("renders clickable links wrapping both count and label for each viewed-user tab", () => {
    const markup = renderToStaticMarkup(
      <ProfileStats
        activeTab="library"
        baseHref="/u/alex"
        counts={{ rated: 12, reviews: 4, tracked: 25, collections: 3 }}
      />,
    );

    expect(markup).toContain('href="/u/alex"');
    expect(markup).toContain(">12<");
    expect(markup).toContain(">Ratings<");

    expect(markup).toContain('href="/u/alex?tab=reviews"');
    expect(markup).toContain(">4<");
    expect(markup).toContain(">Reviews<");

    expect(markup).toContain('href="/u/alex?tab=library"');
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain(">25<");
    expect(markup).toContain(">Library<");

    expect(markup).toContain('href="/u/alex?tab=collections"');
    expect(markup).toContain(">3<");
    expect(markup).toContain(">Collections<");
  });
});

describe("FollowListDialog", () => {
  it("renders clickable triggers wrapping both count and label for followers and following", () => {
    const followersMarkup = renderToStaticMarkup(
      <FollowListDialog
        count={1}
        direction="followers"
        userId="user-1"
        viewer={{ userId: "viewer-1" }}
      />,
    );
    const followingMarkup = renderToStaticMarkup(
      <FollowListDialog
        count={8}
        direction="following"
        userId="user-1"
        viewer={{ userId: "viewer-1" }}
      />,
    );

    expect(followersMarkup).toContain("<button");
    expect(followersMarkup).toContain(">1<");
    expect(followersMarkup).toContain("Follower");

    expect(followingMarkup).toContain("<button");
    expect(followingMarkup).toContain(">8<");
    expect(followingMarkup).toContain("Following");
  });
});

describe("ProfileTabSkeleton", () => {
  it("renders accessible skeleton loading states for grid and review tabs", () => {
    const librarySkeleton = renderToStaticMarkup(
      <ProfileTabSkeleton tab="library" />,
    );
    const reviewsSkeleton = renderToStaticMarkup(
      <ProfileTabSkeleton tab="reviews" />,
    );

    expect(librarySkeleton).toContain('role="status"');
    expect(librarySkeleton).toContain("Loading library");
    expect(reviewsSkeleton).toContain('role="status"');
    expect(reviewsSkeleton).toContain("Loading reviews");
  });
});

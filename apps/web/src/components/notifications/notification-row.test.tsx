import type { NotificationItem } from "@townhawll/notifications";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NotificationRow } from "./notification-row";

const row = {
  id: "notification-id",
  createdAt: "2026-12-13T10:00:00.000Z",
  readAt: null,
};

function render(item: NotificationItem) {
  return renderToStaticMarkup(
    <NotificationRow item={item} onNavigate={() => {}} />,
  );
}

describe("notification row", () => {
  it("links a review like to the reviews section and marks the unread row", () => {
    const href = "/movies/fixture";
    const markup = render({
      ...row,
      type: "REVIEW_LIKED",
      actor: {
        username: "alex",
        displayName: "Alex",
        avatarUrl: null,
        href: "/u/alex",
      },
      reviewId: "review-id",
      title: { id: "title-id", name: "Fixture", posterUrl: null, href },
      href,
    });
    expect(markup).toContain('data-unread-notification="notification-id"');
    expect(markup).toContain('href="/movies/fixture#title-reviews"');
    expect(markup).toContain("liked your review");
    expect(markup).toContain("Fixture");
  });

  it("renders a read release without a link when the title is unavailable", () => {
    const markup = render({
      ...row,
      type: "TITLE_RELEASED",
      title: null,
      message: null,
      href: null,
      readAt: row.createdAt,
    });
    expect(markup).toContain("A title in your library was released.");
    expect(markup).not.toContain("href=");
    expect(markup).not.toContain("data-unread-notification");
  });

  it("links to Account Health with a short summary and keeps moderation details out of the row", () => {
    const markup = render({
      ...row,
      type: "ACCOUNT_WARNING",
      href: "/settings/account-health",
      moderation: {
        actionType: "WARN",
        userFacingReason: "Account Health details",
        expiresAt: null,
        revokedAt: null,
      },
    });
    expect(markup).toContain("You received an account warning.");
    expect(markup).toContain('href="/settings/account-health"');
    expect(markup).not.toContain("Account Health details");
  });
});

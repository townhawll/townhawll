import type { NotificationItem } from "@townhawll/notifications";
import { Avatar } from "@townhawll/ui";
import { Flag, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";

import { TitleArtwork } from "@/components/catalogue/title-artwork";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const calendar = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function relativeDate(date: Date) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / 60_000),
  );
  if (minutes === 0) return "Just now";
  if (minutes < 60) return relative.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, "hour");
  return relative.format(-Math.floor(hours / 24), "day");
}

const accountEvents = {
  ACCOUNT_WARNING: {
    icon: TriangleAlert,
    text: "You received an account warning.",
  },
  ACCOUNT_RESTRICTED: {
    icon: ShieldAlert,
    text: "Your account was restricted.",
  },
  ACCOUNT_BANNED: { icon: ShieldAlert, text: "Your account was suspended." },
  ENFORCEMENT_REVOKED: {
    icon: ShieldCheck,
    text: "An account enforcement action was lifted.",
  },
  CONTENT_HIDDEN: { icon: ShieldAlert, text: "A moderator hid your content." },
  CONTENT_RESTORED: {
    icon: ShieldCheck,
    text: "A moderator restored your content.",
  },
  REPORT_RESOLVED: { icon: Flag, text: "Your report was reviewed." },
};

function describe(item: NotificationItem) {
  if ("actor" in item) {
    const name = item.actor?.displayName ?? "A TownHawll member";
    const detail =
      item.type === "NEW_FOLLOWER" ? (
        "followed you."
      ) : item.type === "REVIEW_LIKED" ? (
        <>
          liked your review
          {item.title && (
            <>
              {" "}
              of <strong>{item.title.name}</strong>
            </>
          )}
          .
        </>
      ) : (
        <>
          liked your collection
          {item.collection && (
            <>
              {" "}
              <strong>{item.collection.name}</strong>
            </>
          )}
          .
        </>
      );
    return {
      image: (
        <Avatar
          alt=""
          className="size-9 rounded-full [&_span]:text-sm"
          fallback={name}
          src={item.actor?.avatarUrl ?? null}
        />
      ),
      text: (
        <>
          <strong>{name}</strong> {detail}
        </>
      ),
      href:
        item.href && item.type === "REVIEW_LIKED"
          ? `${item.href}#title-reviews`
          : item.href,
    };
  }
  if (item.type === "TITLE_RELEASED") {
    const title = item.title;
    const premiered =
      title?.contentType === "SERIES" || title?.contentType === "ANIME";
    return {
      image: (
        <TitleArtwork
          alt=""
          className="w-9"
          sizes="36px"
          kind={
            premiered
              ? "SERIES"
              : title?.contentType === "GAME"
                ? "GAME"
                : "MOVIE"
          }
          src={title?.posterUrl}
        />
      ),
      text: title ? (
        <>
          <strong>{title.name}</strong>
          {item.message?.slice(title.name.length)}
        </>
      ) : (
        "A title in your library was released."
      ),
      href: item.href,
    };
  }
  const { icon: Icon, text } = accountEvents[item.type];
  return {
    image: (
      <span className="grid size-9 place-items-center rounded-full bg-surface-3 text-foreground-secondary">
        <Icon aria-hidden="true" className="size-4" />
      </span>
    ),
    text,
    href: item.href,
  };
}

export function NotificationRow({
  item,
  onNavigate,
}: {
  item: NotificationItem;
  onNavigate: () => void;
}) {
  const { image, text, href } = describe(item);
  const date = new Date(item.createdAt);
  const unread = item.readAt === null;
  const content = (
    <>
      <span aria-hidden="true" className="shrink-0">
        {image}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug wrap-break-word [&_strong]:font-semibold">
          {text}
        </span>
        <time
          className="mt-1 block text-xs text-foreground-muted"
          dateTime={item.createdAt}
          title={calendar.format(date)}
        >
          {relativeDate(date)}
        </time>
      </span>
      {unread && (
        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground">
          <span className="sr-only">Unread</span>
        </span>
      )}
    </>
  );
  const rowStyle = "flex min-h-15 items-start gap-3 rounded-md px-3 py-2.5";
  return (
    <li data-unread-notification={unread ? item.id : undefined}>
      {href ? (
        <Link
          className={`${rowStyle} hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-foreground`}
          href={href}
          prefetch={false}
          onClick={onNavigate}
        >
          {content}
        </Link>
      ) : (
        <div className={rowStyle}>{content}</div>
      )}
    </li>
  );
}

import type { AccountHealthAction } from "@townhawll/auth/account-health";
import { Shield, ShieldAlert, ShieldBan, ShieldCheck } from "lucide-react";

const standings = {
  good: {
    label: "Good standing",
    description:
      "No account restrictions are active. Your usual account features are available.",
    icon: ShieldCheck,
    tone: "text-success",
  },
  warning: {
    label: "Warning issued",
    description:
      "A warning is on record. A warning alone does not limit what you can do.",
    icon: ShieldAlert,
    tone: "text-amber-400",
  },
  restricted: {
    label: "Temporarily restricted",
    description:
      "You can sign in, browse, manage your library, and block or unblock accounts. Some community changes are limited.",
    icon: ShieldAlert,
    tone: "text-orange-400",
  },
  temporary: {
    label: "Temporarily suspended",
    description:
      "You can browse publicly. Signing in and using account features are unavailable until all active suspensions end.",
    icon: ShieldBan,
    tone: "text-danger",
  },
  permanent: {
    label: "Permanently suspended",
    description:
      "You can browse publicly. This suspension has no scheduled end. Signing in and account features are unavailable.",
    icon: ShieldBan,
    tone: "text-danger",
  },
} as const;

export function StandingNotice({
  standing,
  scheduled = true,
}: {
  standing: keyof typeof standings;
  scheduled?: boolean;
}) {
  const { label, description, icon: Icon, tone } = standings[standing];
  return (
    <div className="flex items-start gap-3 border-y border-border-subtle py-4">
      <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${tone}`} />
      <div>
        <h2 className={`text-base font-semibold ${tone}`}>
          {standing === "restricted" && !scheduled ? "Restricted" : label}
        </h2>
        <p className="mt-1 text-sm text-foreground-secondary">{description}</p>
      </div>
    </div>
  );
}

const descriptions = {
  WARN: [
    "Warning",
    "A moderator issued a warning about activity on this account.",
    "A warning does not limit account features.",
  ],
  RESTRICT: [
    "Temporary restriction",
    "A moderator restricted community activity on this account.",
    "Limits actions such as posting or editing reviews, rating titles, changing votes or collections, and submitting reports.",
  ],
  BAN: [
    "Suspension",
    "A moderator suspended access to this account.",
    "Blocks sign-in and authenticated account features.",
  ],
  HIDE_REVIEW: [
    "Review hidden",
    "A moderator removed one of your reviews from public view.",
    "The review is hidden from public listings while the action is active.",
  ],
  HIDE_COLLECTION: [
    "Collection hidden",
    "A moderator removed one of your collections from public view.",
    "The collection is hidden from public listings while the action is active.",
  ],
} as const;

const statusLabels = {
  ACTIVE: "Active",
  RECORDED: "Recorded",
  REVOKED: "Revoked",
  EXPIRED: "Expired",
};
const formatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function DateTime({ value }: { value: Date }) {
  return (
    <time dateTime={value.toISOString()}>{formatter.format(value)} UTC</time>
  );
}

export function HealthActionList({
  actions,
  empty,
}: {
  actions: readonly AccountHealthAction[];
  empty: string;
}) {
  if (!actions.length)
    return <p className="text-sm text-foreground-secondary">{empty}</p>;
  return (
    <ul className="divide-y divide-border-subtle border-y border-border-subtle">
      {actions.map((action) => {
        const [label, fallback, impact] = descriptions[action.type];
        return (
          <li key={action.id} className="flex items-start gap-3 py-3">
            <Shield
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-foreground-secondary"
            />
            <div className="min-w-0 space-y-1 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="font-medium">
                  {action.type === "BAN"
                    ? `${action.expiresAt ? "Temporary" : "Permanent"} suspension`
                    : label}
                </h3>
                <span className="text-xs text-foreground-secondary">
                  {statusLabels[action.status]}
                </span>
              </div>
              <p className="wrap-anywhere whitespace-pre-wrap">
                {action.userFacingReason ?? fallback}
              </p>
              {action.status === "ACTIVE" && (
                <p className="text-foreground-secondary">{impact}</p>
              )}
              <p className="flex flex-wrap gap-x-3 text-xs text-foreground-secondary">
                <span>
                  Issued <DateTime value={action.createdAt} />
                </span>
                {action.expiresAt && (
                  <span>
                    {action.status === "EXPIRED" ? "Expired" : "Scheduled end"}{" "}
                    <DateTime value={action.expiresAt} />
                  </span>
                )}
                {!action.expiresAt && action.type === "BAN" && (
                  <span>No scheduled end</span>
                )}
                {action.revokedAt && (
                  <span>
                    Revoked <DateTime value={action.revokedAt} />
                  </span>
                )}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

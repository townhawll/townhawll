import {
  reportReasonLabels,
  reportTargetLabels,
} from "@townhawll/content/report-contracts";

export const reportsPath = "/moderation/reports";
export const historyPath = "/moderation/history";
export const accountPath = (id: string) =>
  `/moderation/accounts/${encodeURIComponent(id)}`;
export const isId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

export const reportStatuses = {
  PENDING: "Pending",
  IN_REVIEW: "In review",
  RESOLVED: "Resolved",
  DISMISSED: "Dismissed",
} as const;
export const actionLabels = {
  WARN: "Warning",
  RESTRICT: "Restriction",
  BAN: "Ban",
  HIDE_REVIEW: "Hide review",
  HIDE_COLLECTION: "Hide collection",
} as const;
export const enforcementLabels = {
  ACTIVE: "Active",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
  RECORDED: "Recorded",
} as const;
export const enforcementTargets = {
  user: "Account",
  review: "Review",
  collection: "Collection",
} as const;
export { reportReasonLabels, reportTargetLabels };

export type Query = Record<string, string | string[] | undefined>;

export function param(query: Query, key: string) {
  const value = query[key];
  return typeof value === "string" ? value : "";
}

export function option<T extends string>(
  value: string,
  labels: Record<T, string>,
): T | undefined {
  return (Object.keys(labels) as T[]).find((key) => key === value);
}

export function options(labels: Readonly<Record<string, string>>, all: string) {
  return [
    { value: "", label: all },
    ...Object.entries(labels).map(([value, label]) => ({ value, label })),
  ];
}

export function pageNumber(value: string) {
  return /^\d{1,5}$/.test(value) ? Math.max(1, Number(value)) : 1;
}

export function dateBoundary(value: string, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const day = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== value
  )
    return undefined;
  if (end) day.setUTCDate(day.getUTCDate() + 1);
  return day;
}

const formatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
export function dateText(value: Date | null | undefined) {
  return value ? `${formatter.format(value)} UTC` : "–";
}

export function personLabel(
  person: {
    id: string;
    profile: { username: string | null; displayName: string | null } | null;
  } | null,
  fallback = "Unavailable account",
) {
  return (
    person?.profile?.displayName ??
    person?.profile?.username ??
    person?.id ??
    fallback
  );
}

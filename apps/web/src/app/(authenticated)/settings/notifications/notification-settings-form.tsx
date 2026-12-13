"use client";

import type { NotificationPreferences } from "@townhawll/notifications";
import { Button, Spinner } from "@townhawll/ui";
import { ShieldCheck } from "lucide-react";
import { useId, useRef, useState } from "react";

import {
  getNotificationPreferencesAction,
  updateNotificationPreferencesAction,
} from "@/lib/notification-actions";

const settings = [
  {
    key: "notifyNewFollowers",
    label: "New followers",
    description: "When someone follows your profile.",
  },
  {
    key: "notifyReviewLikes",
    label: "Review likes",
    description: "When someone likes one of your reviews.",
  },
  {
    key: "notifyCollectionLikes",
    label: "Collection likes",
    description: "When someone likes one of your collections.",
  },
  {
    key: "notifyTitleReleases",
    label: "Title releases",
    description:
      "When an upcoming game, movie, or show you’re tracking is released.",
  },
  {
    key: "notifyReportUpdates",
    label: "Report updates",
    description: "When a report you submitted has been reviewed.",
  },
] as const satisfies readonly {
  key: keyof NotificationPreferences;
  label: string;
  description: string;
}[];

export function NotificationSettingsForm({
  initial,
}: {
  initial: NotificationPreferences | null;
}) {
  const [prefs, setPrefs] = useState(initial);
  const [saving, setSaving] = useState<
    keyof NotificationPreferences | "loading" | null
  >(null);
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const id = useId();

  async function reload() {
    if (busy.current) return;
    busy.current = true;
    setSaving("loading");
    setError(undefined);
    const result = await getNotificationPreferencesAction().catch(() => null);
    if (result?.ok) setPrefs(result.data);
    else
      setError(result?.error ?? "Could not load your preferences. Try again.");
    busy.current = false;
    setSaving(null);
  }

  async function update(key: keyof NotificationPreferences) {
    if (!prefs || busy.current) return;
    busy.current = true;
    setSaving(key);
    setError(undefined);
    const value = !prefs[key];
    setPrefs({ ...prefs, [key]: value });
    const result = await updateNotificationPreferencesAction({
      [key]: value,
    }).catch(() => null);
    if (result?.ok) setPrefs(result.data);
    else {
      setPrefs(prefs);
      setError(result?.error ?? "Could not save your preference. Try again.");
    }
    busy.current = false;
    setSaving(null);
  }

  return (
    <>
      {prefs ? (
        <section
          aria-label="Notification preferences"
          className="divide-y divide-border-subtle border-t border-border-subtle"
        >
          {settings.map(({ key, label, description }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-4 py-3.5"
            >
              <div className="min-w-0">
                <label
                  htmlFor={`${id}-${key}`}
                  className="cursor-pointer text-sm font-medium"
                >
                  {label}
                </label>
                <p
                  id={`${id}-${key}-description`}
                  className="mt-0.5 text-sm text-foreground-secondary"
                >
                  {description}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {saving === key && (
                  <Spinner label={`Saving ${label.toLowerCase()}`} size={14} />
                )}
                <input
                  id={`${id}-${key}`}
                  type="checkbox"
                  role="switch"
                  checked={prefs[key]}
                  aria-disabled={saving !== null}
                  aria-describedby={`${id}-${key}-description`}
                  onChange={() => void update(key)}
                  className="relative h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-full border border-border-default bg-surface-3 before:absolute before:top-[3px] before:left-[3px] before:size-4 before:rounded-full before:bg-foreground-muted checked:border-foreground checked:bg-foreground checked:before:translate-x-4 checked:before:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground aria-disabled:cursor-wait"
                />
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {saving === "loading" ? (
            <Spinner label="Loading notification preferences" />
          ) : (
            <>
              {!error && (
                <p role="alert" className="text-sm text-foreground-secondary">
                  Could not load your preferences.
                </p>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void reload()}
              >
                Try again
              </Button>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <section
        aria-labelledby={`${id}-safety`}
        className="flex items-start gap-3 border-t border-border-subtle pt-4"
      >
        <ShieldCheck
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-foreground-secondary"
        />
        <div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 id={`${id}-safety`} className="text-sm font-semibold">
              Account Safety Updates
            </h2>
            <span className="text-xs text-foreground-muted">
              Always enabled
            </span>
          </div>
          <p className="mt-1 text-sm text-foreground-secondary">
            Warnings, restrictions, suspensions, lifted enforcement, and
            moderation actions on your content.
          </p>
        </div>
      </section>
    </>
  );
}

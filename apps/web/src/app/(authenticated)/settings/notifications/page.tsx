import { db } from "@townhawll/db";
import { getNotificationPreferences } from "@townhawll/notifications";
import type { Metadata } from "next";

import { getCurrentSession, requireCurrentUser } from "@/lib/current-user";
import { NotificationSettingsForm } from "./notification-settings-form";

export const metadata: Metadata = {
  title: "Notifications — TownHawll",
  robots: { index: false, follow: false },
};

export default async function NotificationSettingsPage() {
  await requireCurrentUser("/settings/notifications");
  const prefs = await getNotificationPreferences(
    db,
    await getCurrentSession(),
  ).catch(() => null);

  return (
    <div className="space-y-5 py-5 sm:py-7">
      <h1 className="text-3xl font-semibold tracking-tight">Notifications</h1>
      <NotificationSettingsForm initial={prefs} />
    </div>
  );
}

import { Spinner } from "@townhawll/ui";

export default function LoadingNotificationSettings() {
  return (
    <div className="space-y-5 py-5 sm:py-7">
      <h1 className="text-3xl font-semibold tracking-tight">Notifications</h1>
      <Spinner label="Loading notification preferences" />
    </div>
  );
}

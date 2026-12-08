import Link from "next/link";
import { notFound } from "next/navigation";
import { readActivity } from "@townhawll/audit/activity";
import { PERMISSION } from "@townhawll/auth/permissions";
import { Badge } from "@townhawll/ui";
import { requireCurrentPermission } from "@/lib/current-staff";

const path = "/system/audit";
export const metadata = { title: "Audit event | TownHawll Admin" };

export default async function AuditEventPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const staff = await requireCurrentPermission(PERMISSION.AUDIT_READ, path);
  const { eventId } = await params;
  const event = await readActivity(staff, eventId);
  if (!event) notFound();
  const details = [
    [
      "Staff member",
      event.actor.name
        ? `${event.actor.name} · ${event.actorId}`
        : event.actorId,
    ],
    ["Roles at the time", event.actorRoles.join(", ")],
    [
      "Affected entity",
      [event.targetType, event.targetId].filter(Boolean).join(" · "),
    ],
    ["Recorded at", event.createdAt.toISOString()],
    ["Request ID", event.requestId],
    ["Reason", event.reason],
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link
        href={path}
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to activity
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="break-all text-2xl font-semibold tracking-tight">
          {event.action}
        </h1>
        <Badge className="capitalize">{event.result.toLowerCase()}</Badge>
      </div>
      <dl className="grid gap-4 rounded-lg border border-border-default bg-surface-1 p-4 sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm text-foreground-secondary">{label}</dt>
            <dd className="mt-1 break-words text-sm">
              {value || "Not recorded"}
            </dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="audit-changes" className="space-y-3">
        <h2 id="audit-changes" className="font-semibold">
          Recorded changes
        </h2>
        {event.changes && Object.keys(event.changes).length ? (
          <dl className="divide-y divide-border-default rounded-lg border border-border-default">
            {Object.entries(event.changes).map(([field, value]) => (
              <div key={field} className="space-y-1 px-4 py-3 text-sm">
                <dt className="font-medium">
                  {field.replace(/([a-z])([A-Z])/g, "$1 $2")}
                </dt>
                <dd>
                  <pre className="whitespace-pre-wrap break-words text-xs text-foreground-secondary">
                    {JSON.stringify(value, null, 2)}
                  </pre>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-foreground-secondary">
            {event.changes
              ? "No field changes were recorded."
              : "Change details are unavailable in the supported audit format."}
          </p>
        )}
      </section>
    </div>
  );
}

import Link from "next/link";
import { PERMISSION } from "@townhawll/auth/permissions";
import { catalogueOperationsSummary } from "@townhawll/content/catalogue-operations";
import { Badge, Button, Input } from "@townhawll/ui";
import { changeMediaSwitch } from "../../operations/jobs/actions";
import { requireCurrentAllPermissions } from "@/lib/current-staff";

const path = "/system/kill-switches";
export const metadata = { title: "Catalogue media controls | TownHawll Admin" };
const effects: Record<string, string> = {
  INGESTION: "Pauses new artwork selections and manual media retries.",
  PROCESSING:
    "Pauses dispatch recovery, new processor runs and processing reconciliation. In-flight work can finish.",
  MAINTENANCE:
    "Pauses media cleanup, reconciliation and rollback. Version history remains readable.",
};
const messages: Record<string, string> = {
  updated: "The control was updated and recorded in the audit log.",
  unchanged: "The control is already in the requested state.",
  conflict:
    "Another staff member changed this control. Review its current state before trying again.",
  invalid: "Enter a reason and confirm the change.",
  error: "The control could not be saved. Try again.",
};

export default async function MediaControlsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const staff = await requireCurrentAllPermissions(
    [PERMISSION.OPERATIONS_READ, PERMISSION.SYSTEM_MANAGE_KILL_SWITCHES],
    path,
  );
  const { switches } = await catalogueOperationsSummary(staff);
  const { notice } = await searchParams;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link
        href="/operations/jobs"
        className="text-sm text-foreground-secondary hover:underline"
      >
        Back to operations
      </Link>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          Catalogue media controls
        </h1>
        <p className="mt-1 text-sm text-foreground-secondary">
          Pause or resume work in this environment. Deployment-level disables
          take precedence.
        </p>
      </header>
      {notice && Object.hasOwn(messages, notice) && (
        <p
          role="status"
          className="rounded-lg border border-border-default p-3 text-sm"
        >
          {messages[notice]}
        </p>
      )}
      <ul className="space-y-3">
        {switches.map((control) => (
          <li
            key={control.key}
            className="space-y-3 rounded-lg border border-border-default bg-surface-1 p-4"
          >
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-semibold capitalize">
                {control.key.toLowerCase()}
              </h2>
              <Badge>
                {!control.environmentEnabled
                  ? "Disabled in admin environment"
                  : control.paused
                    ? "Paused"
                    : "Enabled locally"}
              </Badge>
            </div>
            <p className="text-sm text-foreground-secondary">
              {effects[control.key]}
            </p>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">
                {control.paused ? "Resume" : "Pause"}{" "}
                {control.key.toLowerCase()}
              </summary>
              <form
                action={changeMediaSwitch}
                className="mt-3 grid max-w-lg gap-3"
              >
                <input type="hidden" name="key" value={control.key} />
                <input type="hidden" name="revision" value={control.revision} />
                <input
                  type="hidden"
                  name="paused"
                  value={String(!control.paused)}
                />
                <label className="grid gap-1.5">
                  Reason
                  <Input
                    name="reason"
                    autoComplete="off"
                    required
                    maxLength={500}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    name="confirmed"
                    type="checkbox"
                    value="yes"
                    required
                  />
                  Confirm this environment change
                </label>
                <Button type="submit" className="justify-self-start">
                  {control.paused ? "Resume" : "Pause"}
                </Button>
              </form>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

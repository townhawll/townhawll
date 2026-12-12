import type { Metadata } from "next";
import Link from "next/link";
import { SuspensionForms } from "./suspension-forms";

export const metadata: Metadata = {
  title: "Suspension status | TownHawll",
  robots: { index: false, follow: false },
};

export default function SuspensionStatusPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Check suspension status
        </h1>
        <p className="mt-2 text-sm text-foreground-secondary">
          Verify your email to view an active suspension and when it ends.
        </p>
      </div>
      <SuspensionForms />
      <Link className="text-sm underline underline-offset-4" href="/login">
        Back to sign in
      </Link>
    </div>
  );
}

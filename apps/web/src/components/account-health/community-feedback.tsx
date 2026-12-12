import { communityRestrictedMessage } from "@townhawll/auth/guards";
import Link from "next/link";

export function CommunityFeedback({
  message = communityRestrictedMessage,
}: {
  message?: string;
}) {
  return (
    <>
      {message}
      {message === communityRestrictedMessage && (
        <>
          {" "}
          <Link
            href="/settings/account-health"
            className="font-medium underline underline-offset-4"
          >
            View Account Health
          </Link>
        </>
      )}
    </>
  );
}

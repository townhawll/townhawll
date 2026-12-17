"use client";

import { useLinkStatus } from "next/link";

export function TitleLinkStatus() {
  const { pending } = useLinkStatus();

  return pending ? (
    <span
      role="status"
      className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/85 px-2 py-1 text-xs font-medium text-white"
    >
      Opening…
    </span>
  ) : null;
}

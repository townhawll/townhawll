"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

export function CopyIdButton({
  label = "Copy ID",
  value,
}: {
  label?: string;
  value: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      aria-label={copied ? "Copied" : label}
      className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
      onClick={() => {
        void handleCopy();
      }}
      title={copied ? "Copied" : label}
      type="button"
    >
      {copied ? (
        <>
          <Check aria-hidden="true" className="size-3 text-emerald-400" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy aria-hidden="true" className="size-3" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

"use client";

import { Button } from "@townhawll/ui";
import { Share2 } from "lucide-react";
import { useState } from "react";

export function ShareLinkButton({
  title,
  path,
}: {
  title: string;
  path: string;
}) {
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  async function share() {
    setNotice(undefined);
    const url = new URL(path, window.location.origin).href;
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title, url });
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError")
            return;
        }
      }
      await navigator.clipboard.writeText(url);
      setNotice({ error: false, text: "Link copied." });
    } catch {
      setNotice({
        error: true,
        text: "Could not copy the link. Copy the URL from your browser.",
      });
    }
  }
  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => void share()}
      >
        <Share2 aria-hidden="true" className="size-4" /> Share
      </Button>
      {notice && (
        <p
          role={notice.error ? "alert" : "status"}
          className={
            notice.error
              ? "text-xs text-danger"
              : "text-xs text-foreground-secondary"
          }
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}

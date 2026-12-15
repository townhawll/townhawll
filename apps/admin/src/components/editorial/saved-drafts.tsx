import Link from "next/link";
import { Badge } from "@townhawll/ui";
import type { EditorialDraftSummary } from "@townhawll/content/editorial-contracts";

export function SavedDrafts({
  drafts,
}: Readonly<{ drafts: EditorialDraftSummary[] }>) {
  if (!drafts.length) return null;
  return (
    <section
      className="mt-6 mb-6 border-b border-border-default pb-5"
      aria-labelledby="saved-drafts-heading"
    >
      <h2 id="saved-drafts-heading" className="text-sm font-semibold">
        Working Drafts
      </h2>
      <p className="mt-1 text-xs text-foreground-muted">
        Your latest saved work. Opening a game draft refreshes related game
        content.
      </p>
      <ul className="mt-3 grid gap-2 md:grid-cols-2">
        {drafts.map((draft) => {
          const game = draft.type === "GAME";
          const step =
            game && draft.currentStep === 8
              ? 7
              : game && draft.currentStep === 7
                ? 8
                : draft.currentStep;
          return (
            <li key={draft.id}>
              <Link
                className="flex items-center justify-between gap-3 rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm hover:bg-surface-2"
                href={`/content/drafts/${draft.id}`}
              >
                <span className="min-w-0 truncate">
                  {draft.title || "Untitled draft"}
                  <span className="ml-2 text-xs text-foreground-muted">
                    {draft.type} · {step}/{game ? 8 : 7}
                  </span>
                </span>
                <Badge>
                  {draft.status === "READY" ? "Validated" : "Working"}
                </Badge>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

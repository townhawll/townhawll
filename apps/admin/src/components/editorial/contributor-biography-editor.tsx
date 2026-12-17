"use client";
import type { EditorialCandidate } from "@townhawll/content/editorial-contracts";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  biographyInputField,
  biographyIsAccepted,
  biographyReusesCatalogue,
  biographyNeedsPreparation,
  editPersonBiography,
} from "@townhawll/content/editorial";
import {
  textareaClass,
  EditorButton as Button,
  type SectionProps,
} from "./fields";

export function ContributorBiographyEditor({
  person,
  document,
  edits,
  onChange,
  onReviewBiography,
  biographiesPreparing = false,
  savingBiography,
}: Pick<
  SectionProps,
  | "document"
  | "edits"
  | "onChange"
  | "onReviewBiography"
  | "biographiesPreparing"
  | "savingBiography"
> & { person: EditorialCandidate["people"][number] }) {
  const working = { ...document, edits },
    input = biographyInputField(working, person),
    text = input.state === "known" ? input.value : "",
    accepted = biographyIsAccepted(working, person),
    reused = accepted && biographyReusesCatalogue(working, person, input),
    saving = savingBiography === providerIdentityKey(person.identity),
    preparing =
      !reused &&
      biographiesPreparing &&
      biographyNeedsPreparation(working, person.identity),
    proposal = document.biographies?.find(
      (row) =>
        providerIdentityKey(row.identity) ===
        providerIdentityKey(person.identity),
    ),
    catalogue =
      input.state === "known" &&
      input.evidence.includes("TOWNHAWLL_EXISTING_PERSON");
  return (
    <div className="mt-2 space-y-2" aria-label={`Biography for ${person.name}`}>
      <label className="block text-xs font-medium text-foreground-secondary">
        Biography
        <textarea
          className={`${textareaClass} mt-1 min-h-28`}
          value={text}
          maxLength={100000}
          placeholder="Write a professional biography…"
          onChange={(event) =>
            onChange(editPersonBiography(edits, person, event.target.value))
          }
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground-muted">
        <span aria-live="polite">
          {saving
            ? "Saving decision…"
            : preparing
              ? "Preparing biography…"
              : accepted
                ? reused
                  ? "Reused"
                  : "Accepted"
                : "Not accepted"}
          {!preparing &&
            (catalogue || reused
              ? " · Catalogue biography"
              : proposal?.quality === "SHORT"
                ? " · Short introduction"
                : "")}
        </span>
        {!reused && (
          <Button
            variant="secondary"
            disabled={
              biographiesPreparing ||
              accepted ||
              !text.trim() ||
              !onReviewBiography
            }
            onClick={() => {
              if (!biographiesPreparing)
                void onReviewBiography?.(person.identity, "ACCEPTED");
            }}
          >
            {saving ? "Saving…" : accepted ? "Accepted" : "Accept biography"}
          </Button>
        )}
      </div>
      {!preparing && !text.trim() && (
        <p className="text-xs text-foreground-muted">
          Write a biography and accept it before catalogue submission. You can
          save the draft unfinished.
        </p>
      )}
      {catalogue && (
        <p className="text-xs text-foreground-muted">
          Edits stay in this draft; the shared catalogue biography is unchanged.
        </p>
      )}
    </div>
  );
}

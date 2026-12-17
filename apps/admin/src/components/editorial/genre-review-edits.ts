import type { EditorialEdits } from "@townhawll/content/editorial-contracts";
import { emptyTaxonomySelection } from "@townhawll/content/taxonomy";

const equal = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

export function genreReviewBlockReason(
  saved: EditorialEdits,
  working: EditorialEdits,
) {
  if (!equal(saved.changes.title?.isAnime, working.changes.title?.isAnime))
    return "Save the anime classification change before reviewing AI genres.";
  if (
    !equal(
      saved.canonicalTaxonomy?.genreIds ?? [],
      working.canonicalTaxonomy?.genreIds ?? [],
    )
  )
    return "Save the manual genre changes before reviewing AI genres.";
}

function preserveLocalFields<T extends object>(
  before: T,
  working: T,
  saved: T,
) {
  const result = { ...saved };
  for (const key in { ...before, ...working }) {
    if (equal(before[key], working[key])) continue;
    if (Object.hasOwn(working, key)) result[key] = working[key];
    else delete result[key];
  }
  return result;
}

export function reconcileGenreReviewEdits(
  before: EditorialEdits,
  working: EditorialEdits,
  saved: EditorialEdits,
): EditorialEdits {
  const result = preserveLocalFields(before, working, saved);
  result.changes = preserveLocalFields(
    before.changes,
    working.changes,
    saved.changes,
  );
  if (
    working.changes.title &&
    !equal(before.changes.title, working.changes.title)
  )
    result.changes.title = preserveLocalFields(
      before.changes.title ?? {},
      working.changes.title,
      saved.changes.title ?? {},
    );

  const localOverview = working.changes.title?.overview;
  const previousOverview = before.changes.title?.overview;
  const savedOverview = saved.changes.title?.overview;
  if (
    !equal(previousOverview, localOverview) &&
    !equal(previousOverview, savedOverview) &&
    !equal(localOverview, savedOverview) &&
    equal(before.overviewSelection, working.overviewSelection)
  )
    result.overviewSelection = { source: "CUSTOM", operationId: null };

  if (!equal(before.canonicalTaxonomy, working.canonicalTaxonomy)) {
    const beforeTaxonomy = before.canonicalTaxonomy ?? emptyTaxonomySelection();
    const workingTaxonomy =
      working.canonicalTaxonomy ?? emptyTaxonomySelection();
    const savedTaxonomy = saved.canonicalTaxonomy ?? emptyTaxonomySelection();
    result.canonicalTaxonomy = preserveLocalFields(
      beforeTaxonomy,
      workingTaxonomy,
      savedTaxonomy,
    );
    const mergeSelection = <T>(before: T[], local: T[], saved: T[]) => [
      ...saved.filter((id) => !before.includes(id) || local.includes(id)),
      ...local.filter((id) => !before.includes(id) && !saved.includes(id)),
    ];
    // Keep new AI selections alongside manual changes made during the request.
    result.canonicalTaxonomy.genreIds = mergeSelection(
      beforeTaxonomy.genreIds,
      workingTaxonomy.genreIds,
      savedTaxonomy.genreIds,
    );
    result.canonicalTaxonomy.keywordIds = mergeSelection(
      beforeTaxonomy.keywordIds,
      workingTaxonomy.keywordIds,
      savedTaxonomy.keywordIds,
    );
    const evidenceById = (rows: typeof beforeTaxonomy.keywordEvidence) =>
      Object.fromEntries(rows.map((row) => [row.keywordId, row]));
    result.canonicalTaxonomy.keywordEvidence = Object.values(
      preserveLocalFields(
        evidenceById(beforeTaxonomy.keywordEvidence),
        evidenceById(workingTaxonomy.keywordEvidence),
        evidenceById(savedTaxonomy.keywordEvidence),
      ),
    ).filter(({ keywordId }) =>
      result.canonicalTaxonomy!.keywordIds.includes(keywordId),
    );
  }
  // AI review history is writable only through server-side decision services.
  if (saved.aiReviews) result.aiReviews = saved.aiReviews;
  else delete result.aiReviews;
  return result;
}

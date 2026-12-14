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
    // Apply local genre additions/removals to the saved selection, retaining
    // genres newly accepted by this request even if local input arrived late.
    result.canonicalTaxonomy.genreIds = [
      ...savedTaxonomy.genreIds.filter(
        (id) =>
          !beforeTaxonomy.genreIds.includes(id) ||
          workingTaxonomy.genreIds.includes(id),
      ),
      ...workingTaxonomy.genreIds.filter(
        (id) =>
          !beforeTaxonomy.genreIds.includes(id) &&
          !savedTaxonomy.genreIds.includes(id),
      ),
    ];
  }
  // AI review history is writable only through server-side decision services.
  if (saved.aiReviews) result.aiReviews = saved.aiReviews;
  else delete result.aiReviews;
  return result;
}

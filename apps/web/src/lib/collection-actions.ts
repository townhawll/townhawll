"use server";

import {
  AccountUnavailableError,
  AuthenticationRequiredError,
  EmailVerificationRequiredError,
  requireVerifiedUser,
} from "@townhawll/auth/guards";
import {
  CollectionEngagementError,
  setCollectionBookmark,
  setCollectionLike,
} from "@townhawll/content/collection-engagement";
import {
  addCollectionItems,
  CollectionItemError,
  listOwnCollectionsForTitle,
  removeCollectionItem,
  reorderCollectionItems,
} from "@townhawll/content/collection-items";
import {
  CollectionOperationError,
  createCollection,
  deleteCollection,
  updateCollection,
  type CreateCollectionInput,
  type UpdateCollectionInput,
} from "@townhawll/content/collections";
import { browsePublicCatalogue } from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { refresh } from "next/cache";

import { getCurrentSession } from "./current-user";
import { toCatalogueTitleItem } from "./public-catalogue-adapters";

type Session = Awaited<ReturnType<typeof getCurrentSession>>;
type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const log = createLogger("web");

async function run<T>(
  work: (session: Session) => Promise<T>,
  changed = false,
): Promise<Result<T>> {
  try {
    const result = await work(await getCurrentSession());
    if (changed) refresh();
    return { ok: true, data: result };
  } catch (error) {
    if (error instanceof AuthenticationRequiredError)
      return { ok: false, error: "Sign in to use collections." };
    if (error instanceof EmailVerificationRequiredError)
      return { ok: false, error: "Verify your email to use collections." };
    if (
      error instanceof CollectionOperationError ||
      error instanceof CollectionItemError ||
      error instanceof CollectionEngagementError ||
      error instanceof AccountUnavailableError
    )
      return { ok: false, error: error.message };
    if (error instanceof Error && error.name === "ZodError")
      return {
        ok: false,
        error: "Check the collection details and try again.",
      };
    log.error({
      event: "collection_action_failed",
      error: serializeSafeError(error),
    });
    return { ok: false, error: "Could not complete this change. Try again." };
  }
}

export async function createCollectionAction(input: CreateCollectionInput) {
  return run((session) => createCollection(db, session, input));
}

export async function updateCollectionAction(input: UpdateCollectionInput) {
  return run((session) => updateCollection(db, session, input), true);
}

export async function deleteCollectionAction(id: string) {
  return run((session) => deleteCollection(db, session, id));
}

export async function addCollectionTitlesAction(
  collectionId: string,
  titleIds: string[],
) {
  return run(
    (session) => addCollectionItems(db, session, { collectionId, titleIds }),
    true,
  );
}

export async function removeCollectionTitleAction(
  collectionId: string,
  titleId: string,
) {
  return run(
    (session) => removeCollectionItem(db, session, { collectionId, titleId }),
    true,
  );
}

export async function reorderCollectionTitlesAction(
  collectionId: string,
  titleIds: string[],
) {
  return run(
    (session) =>
      reorderCollectionItems(db, session, { collectionId, titleIds }),
    true,
  );
}

export async function toggleCollectionLikeAction(
  collectionId: string,
  enabled: boolean,
) {
  return run(
    (session) => setCollectionLike(db, session, { collectionId, enabled }),
    true,
  );
}

export async function toggleCollectionBookmarkAction(
  collectionId: string,
  enabled: boolean,
) {
  return run(
    (session) => setCollectionBookmark(db, session, { collectionId, enabled }),
    true,
  );
}

export async function getTitleCollectionsAction(titleId: string) {
  return run((session) => listOwnCollectionsForTitle(db, session, titleId));
}

export async function findCollectionTitlesAction(query: string) {
  return run(async (session) => {
    requireVerifiedUser(session);
    const result = await browsePublicCatalogue(db, { query, pageSize: 15 });
    return result.items.map(toCatalogueTitleItem);
  });
}

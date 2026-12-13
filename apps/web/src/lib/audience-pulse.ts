import {
  getAudiencePulse as readPulse,
  getViewerTitleRating as readViewerRating,
  removeTitleRating as deleteRating,
  setTitleRating as writeRating,
  type SetTitleRatingInput,
} from "@townhawll/content/audience-pulse";
import { db } from "@townhawll/db";

import { auth } from "@/auth";
import { getCurrentSession } from "@/lib/current-user";

export async function getAudiencePulse(titleId: string, seasonId?: string) {
  return readPulse(db, titleId, await getCurrentSession(), seasonId);
}

export async function getViewerTitleRating(titleId: string) {
  return readViewerRating(db, await auth(), titleId);
}

export async function setTitleRating(input: SetTitleRatingInput) {
  return writeRating(db, await auth(), input);
}

export async function removeTitleRating(titleId: string, seasonId?: string) {
  return deleteRating(db, await auth(), titleId, seasonId);
}

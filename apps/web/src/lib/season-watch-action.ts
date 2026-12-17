"use server";

import { setSeasonWatched } from "@townhawll/content/season-engagement";
import { db } from "@townhawll/db";
import { refresh } from "next/cache";
import { getCurrentSession } from "./current-user";

export async function setSeasonWatchedAction(
  input: Parameters<typeof setSeasonWatched>[2],
) {
  try {
    const saved = await setSeasonWatched(db, await getCurrentSession(), input);
    if (saved) refresh();
    return saved;
  } catch {
    return false;
  }
}

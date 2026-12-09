import {
  getTitleLibraryState as readTitleState,
  listUserLibrary as readLibrary,
  setGameOwnership as writeGameOwnership,
  setLibraryStatus as writeStatus,
  type ListUserLibraryInput,
  type SetGameOwnershipInput,
  type SetLibraryStatusInput,
} from "@townhawll/content/user-library";
import { db } from "@townhawll/db";

import { auth } from "@/auth";

export async function getTitleLibraryState(titleId: string) {
  return readTitleState(db, await auth(), titleId);
}

export async function listUserLibrary(input?: ListUserLibraryInput) {
  return readLibrary(db, await auth(), input);
}

export async function setLibraryStatus(input: SetLibraryStatusInput) {
  return writeStatus(db, await auth(), input);
}

export async function setGameOwnership(input: SetGameOwnershipInput) {
  return writeGameOwnership(db, await auth(), input);
}

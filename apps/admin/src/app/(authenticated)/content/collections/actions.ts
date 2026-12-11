"use server";

import { PERMISSION } from "@townhawll/auth/permissions";
import { CollectionItemError } from "@townhawll/content/collection-items";
import { CollectionOperationError } from "@townhawll/content/collections";
import { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import { createLogger, serializeSafeError } from "@townhawll/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireCurrentPermission } from "@/lib/current-staff";

const path = "/content/collections";
const log = createLogger("admin.editorial-collections");
const staff = () => requireCurrentPermission(PERMISSION.EDITORIAL_MANAGE, path);

function message(error: unknown) {
  if (
    error instanceof CollectionOperationError ||
    error instanceof CollectionItemError
  )
    return error.message;
  if (error instanceof Error && error.name === "ZodError")
    return "Check the required fields and try again.";
  log.error({
    event: "editorial_collection_action_failed",
    error: serializeSafeError(error),
  });
  return "Unable to save the collection. Try again.";
}

function textField(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
}

export async function createEditorialCollection(data: FormData) {
  const actor = await staff();
  let id: string;
  try {
    ({ id } = await editorialCollectionsAdmin.create(
      actor,
      {
        name: textField(data, "name"),
        description: textField(data, "description"),
      },
      "Created an editorial collection draft.",
    ));
  } catch (error) {
    return { error: message(error) };
  }
  revalidatePath(path);
  return { id };
}

export async function updateEditorialCollection(id: string, input: unknown) {
  const actor = await staff();
  try {
    await editorialCollectionsAdmin.mutate(
      actor,
      id,
      input,
      "Managed an editorial collection.",
    );
  } catch (error) {
    return message(error);
  }
  revalidatePath(path);
  revalidatePath(`${path}/${id}`);
  if (
    input &&
    typeof input === "object" &&
    "action" in input &&
    input.action === "delete"
  )
    redirect(path);
  return "";
}

export async function searchEditorialTitles(query: string) {
  const actor = await staff();
  try {
    return {
      items: await editorialCollectionsAdmin.searchTitles(actor, query),
    };
  } catch (error) {
    return { error: message(error) };
  }
}

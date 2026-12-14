"use server";

import { PERMISSION } from "@townhawll/auth/permissions";
import { FranchiseManagementError } from "@townhawll/content/franchise-admin";
import {
  createLogger,
  getOrCreateRequestId,
  serializeSafeError,
} from "@townhawll/observability";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireCurrentPermission } from "@/lib/current-staff";
import { franchiseAdmin } from "@townhawll/content/franchise-admin";

const path = "/content/franchises";
const logger = createLogger("admin.franchises");

function failure(error: unknown) {
  if (error instanceof FranchiseManagementError) return error.message;
  if (error instanceof Error && error.name === "ZodError")
    return "Check the form fields and try again.";
  logger.error({
    event: "franchise.request_failed",
    error: serializeSafeError(error),
  });
  return "Could not complete the franchise request. Try again.";
}

export async function createFranchise(input: unknown) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_CREATE, path);
  try {
    const franchise = await franchiseAdmin.create(
      staff,
      input,
      getOrCreateRequestId(await headers()),
    );
    revalidatePath(path);
    return { ok: true, id: franchise.id } as const;
  } catch (error) {
    return { ok: false, error: failure(error) } as const;
  }
}

export async function changeFranchise(id: string, input: unknown) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_READ, path);
  try {
    const result = await franchiseAdmin.mutate(
      staff,
      id,
      input,
      getOrCreateRequestId(await headers()),
    );
    revalidatePath(path);
    revalidatePath("/content/catalogue/[titleId]", "page");
    if (!result?.deleted) {
      revalidatePath(`${path}/${id}`);
      const franchise = await franchiseAdmin.get(staff, id);
      if (!franchise)
        throw new FranchiseManagementError("Franchise not found.");
      return { ok: true, franchise } as const;
    }
  } catch (error) {
    return { ok: false, error: failure(error) } as const;
  }
  redirect(path);
}

export async function searchFranchiseTitles(id: string, query: string) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_UPDATE, path);
  try {
    return {
      ok: true,
      items: await franchiseAdmin.searchTitles(staff, id, query),
    } as const;
  } catch (error) {
    return { ok: false, error: failure(error) } as const;
  }
}

export async function refreshFranchise(id: string) {
  const staff = await requireCurrentPermission(PERMISSION.CONTENT_READ, path);
  return franchiseAdmin.get(staff, id);
}

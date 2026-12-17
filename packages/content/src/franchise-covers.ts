import { lockCoverOwner } from "@townhawll/db/cover-media";
import { appendAuditEvent } from "@townhawll/audit/server";
import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import type { PrivateObjectStorage } from "@townhawll/storage";

import { canonicalIdSchema } from "./contracts.ts";
import { touchFranchises } from "./franchise-membership.ts";
import {
  CoverTargetUnavailableError,
  managedCoverUrl,
  readManagedCover,
  readCoverProgress,
  removeManagedCover,
  replaceManagedCover,
  type CoverAccess,
  type CoverImage,
  type CoverRow,
} from "./managed-covers.ts";
import { publicCatalogueVisibility } from "./public-catalogue-policy.ts";
import { lockTaxonomy } from "./taxonomy/repository.ts";

export class FranchiseCoverConflictError extends Error {
  override name = "FranchiseCoverConflictError";
  constructor() {
    super("The cover changed. Refresh and try again.");
  }
}

export const getFranchiseCoverUrl = (row: CoverRow, admin = false) =>
  managedCoverUrl("franchises", row, admin ? "admin-franchises" : "franchises");

export async function readFranchiseCover(
  db: Pick<PrismaClient, "franchise">,
  rawId: string,
  staff?: StaffContext,
  storage?: PrivateObjectStorage,
) {
  if (staff) requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  const parsed = canonicalIdSchema.safeParse(rawId);
  if (!parsed.success) return null;
  const row = await db.franchise.findUnique({
    where: {
      id: parsed.data,
      ...(!staff && {
        archivedAt: null,
        titles: { some: { title: publicCatalogueVisibility } },
      }),
    },
    select: { id: true, coverObjectKey: true },
  });
  return readManagedCover("franchises", row, storage);
}

export async function updateFranchiseCover(
  db: PrismaClient,
  staff: StaffContext,
  rawId: string,
  image: CoverImage | null,
  requestId: string,
  storage?: PrivateObjectStorage,
  cancelOnly = false,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
  const id = canonicalIdSchema.parse(rawId);
  const access = franchiseCoverAccess(db);
  const target = {
    scope: "franchises" as const,
    access,
    write: async (
      tx: Prisma.TransactionClient,
      id: string,
      key: string | null,
    ) => {
      // Preserve the previous timestamp until the monotonic revision update.
      await tx.$executeRaw`UPDATE franchises SET cover_object_key = ${key} WHERE id = ${id}`;
      await touchFranchises(tx, [id]);
    },
  };
  const audit = (
    tx: Prisma.TransactionClient,
    targetId: string,
    hasCover: boolean,
  ) =>
    appendAuditEvent(tx, {
      action: hasCover
        ? "catalogue.franchise.cover_updated"
        : "catalogue.franchise.cover_removed",
      targetType: "franchise",
      targetId,
      actorId: staff.userId,
      actorRoles: [...staff.roles],
      requestId,
      result: "SUCCESS",
      changes: { franchise: { hasCover } },
    });
  return image
    ? replaceManagedCover(target, id, image, storage, audit)
    : removeManagedCover(target, id, audit, cancelOnly);
}

function franchiseCoverAccess(db: PrismaClient): CoverAccess {
  return (id, work) =>
    db.$transaction(async (tx) => {
      await lockTaxonomy(tx);
      const row = await lockCoverOwner(tx, {
        scope: "franchises",
        ownerId: id,
      });
      if (!row)
        throw new CoverTargetUnavailableError(
          "Franchise unavailable. Restore it before changing its cover.",
        );
      return work(tx, row);
    });
}

export const franchiseCovers = {
  async read(staff: StaffContext, id: string) {
    return readFranchiseCover((await import("@townhawll/db")).db, id, staff);
  },
  async progress(staff: StaffContext, id: string) {
    requirePermission(staff.roles, PERMISSION.CONTENT_UPDATE);
    return readCoverProgress(
      "franchises",
      canonicalIdSchema.parse(id),
      franchiseCoverAccess((await import("@townhawll/db")).db),
    );
  },
  async write(
    staff: StaffContext,
    id: string,
    image: CoverImage | null,
    requestId: string,
    cancelOnly = false,
  ) {
    return updateFranchiseCover(
      (await import("@townhawll/db")).db,
      staff,
      id,
      image,
      requestId,
      undefined,
      cancelOnly,
    );
  },
};

export { CoverTargetUnavailableError };

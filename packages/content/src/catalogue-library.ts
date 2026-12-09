import { PERMISSION, requirePermission } from "@townhawll/auth/permissions";
import type { StaffContext } from "@townhawll/auth/staff-context";
import type { Prisma, PrismaClient } from "@townhawll/db/runtime-client";
import { getCatalogueR2Storage } from "@townhawll/storage/catalogue-r2";
import { z } from "zod";
const pageSize = 24;
const filters = z.object({
  q: z.string().trim().max(150).default(""),
  type: z.enum(["MOVIE", "SERIES", "GAME"]).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "HIDDEN", "ARCHIVED"]).optional(),
  visibility: z.enum(["active", "deleted"]).default("active"),
  provider: z.enum(["TMDB", "IGDB", "STEAM"]).optional(),
  franchise: z.string().trim().max(150).optional(),
  year: z.coerce.number().int().min(1800).max(9998).optional(),
  sort: z.enum(["updated", "title", "release"]).default("updated"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export function parseCatalogueFilters(input: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(filters.shape).flatMap(([key, schema]) => {
      const value = schema.safeParse(input[key] || undefined);
      return value.success && value.data !== undefined
        ? [[key, value.data]]
        : [];
    }),
  ) as Partial<z.infer<typeof filters>>;
}

export function catalogueArtworkUrl(key?: string) {
  if (!key) return null;
  try {
    return getCatalogueR2Storage().getPublicUrl(key);
  } catch {
    return null;
  }
}

export async function countCatalogueTitlesByStatus(
  db: PrismaClient,
  staff: StaffContext,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  const rows = await db.title.groupBy({
    by: ["type", "publicationStatus"],
    where: { deletedAt: null },
    _count: { _all: true },
  });
  return rows.map(({ type, publicationStatus, _count }) => ({
    type,
    publicationStatus,
    count: _count._all,
  }));
}

export async function listCatalogueTitles(
  db: PrismaClient,
  staff: StaffContext,
  input: Partial<z.input<typeof filters>>,
) {
  requirePermission(staff.roles, PERMISSION.CONTENT_READ);
  const { q, type, status, visibility, provider, franchise, year, sort, page } =
    filters.parse(input);
  const text = { contains: q, mode: "insensitive" } as const;
  const where: Prisma.TitleWhereInput = {
    deletedAt: visibility === "deleted" ? { not: null } : null,
    ...(type && { type }),
    ...(status && { publicationStatus: status }),
    ...(q && {
      OR: [
        { title: text },
        { originalTitle: text },
        { aliases: { some: { name: text } } },
      ],
    }),
    ...(provider && { providerMappings: { some: { provider } } }),
    ...(franchise && {
      franchises: {
        some: {
          franchise: { name: { contains: franchise, mode: "insensitive" } },
        },
      },
    }),
    ...(year && {
      AND: [
        {
          OR: [
            {
              primaryReleaseDate: {
                gte: new Date(`${year}-01-01`),
                lt: new Date(`${year + 1}-01-01`),
              },
            },
            {
              primaryReleaseDate: null,
              partialReleaseDate: { path: ["year"], equals: year },
            },
          ],
        },
      ],
    }),
  };
  const order: Prisma.TitleOrderByWithRelationInput =
    sort === "title"
      ? { title: "asc" }
      : sort === "release"
        ? { primaryReleaseDate: { sort: "desc", nulls: "last" } }
        : { updatedAt: "desc" };
  return db.$transaction(
    async (tx) => {
      const total = await tx.title.count({ where });
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const currentPage = Math.min(page, pages);
      const titles = await tx.title.findMany({
        where,
        skip: (currentPage - 1) * pageSize,
        take: pageSize,
        orderBy: [order, { id: "asc" }],
        select: {
          id: true,
          title: true,
          type: true,
          primaryReleaseDate: true,
          partialReleaseDate: true,
          publicationStatus: true,
          reviewStatus: true,
          deletedAt: true,
          updatedAt: true,
          media: {
            where: {
              visibility: "PUBLIC",
              purpose: { in: ["POSTER", "HERO_ART"] },
            },
            select: {
              purpose: true,
              currentVersionId: true,
              currentVersion: {
                select: {
                  status: true,
                  failureStage: true,
                  variants: { select: { type: true, objectKey: true } },
                },
              },
              versions: {
                where: { selectionRevision: { not: null } },
                take: 1,
                select: {
                  id: true,
                  status: true,
                  dispatchAfter: true,
                  failureMessage: true,
                  claimExpiresAt: true,
                },
              },
            },
          },
        },
      });
      const now = new Date();
      return {
        total,
        pages,
        page: currentPage,
        titles: titles.map(({ media, ...title }) => ({
          ...title,
          artwork: media.map(
            ({
              purpose,
              currentVersion,
              currentVersionId,
              versions: [version],
            }) => ({
              purpose,
              preview:
                currentVersion?.status === "READY" &&
                currentVersion.failureStage !== "storage-integrity"
                  ? catalogueArtworkUrl(
                      currentVersion.variants.find(
                        ({ type }) =>
                          type ===
                          (purpose === "POSTER" ? "CARD" : "OPTIMIZED"),
                      )?.objectKey,
                    )
                  : null,
              state:
                version && version.id !== currentVersionId
                  ? version.dispatchAfter
                    ? "Queued"
                    : version.failureMessage ||
                        (version.claimExpiresAt &&
                          version.claimExpiresAt <= now)
                      ? "Failed"
                      : version.status === "READY"
                        ? "Activating"
                        : version.status === "PROCESSING"
                          ? "Processing"
                          : "Pending"
                  : currentVersion?.status === "READY" &&
                      currentVersion.failureStage !== "storage-integrity"
                    ? "Active"
                    : currentVersion
                      ? "Failed"
                      : "Missing",
            }),
          ),
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

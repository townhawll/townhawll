import { Prisma } from "@townhawll/db/runtime-client";

export const franchiseMemberOrder: Prisma.TitleFranchiseOrderByWithRelationInput[] =
  [
    { position: { sort: "asc", nulls: "last" } },
    { title: { title: "asc" } },
    { titleId: "asc" },
  ];

/** Franchise writers hold the catalogue taxonomy transaction lock. */
export async function touchFranchises(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
) {
  if (!ids.length) return;
  await tx.$executeRaw`
    UPDATE franchises
    SET updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 millisecond')
    WHERE id IN (${Prisma.join(ids)})
  `;
}

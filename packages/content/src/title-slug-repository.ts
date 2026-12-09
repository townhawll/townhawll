import type { Prisma } from "@townhawll/db";
import { titleSlug } from "./title-slugs.ts";

/**
 * Call inside the same transaction that FIRST creates Title and its metadata.
 * The transaction lock serializes allocation across title types; the existing
 * global unique index remains the final protection against other writers.
 * Existing records always return their stored slug, including legacy formats.
 */
export async function allocateTitleSlug(
  tx: Prisma.TransactionClient,
  input: { titleId: string; title: string; releaseYear: number | null },
): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(input.titleId))
    throw new Error("Invalid TownHawll title ID.");
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('townhawll:title-slug-allocation',0))::text`;
  const existing = await tx.title.findUnique({
    where: { id: input.titleId },
    select: { slug: true },
  });
  if (existing) return existing.slug;
  const base = titleSlug(input.title, input.releaseYear);
  if (!base)
    throw new Error("A usable title and original release year are required.");
  for (let attempt = 0; attempt < 8; attempt++) {
    const slug =
      attempt === 0
        ? base
        : titleSlug(
            input.title,
            input.releaseYear,
            attempt === 1 ? input.titleId : `${input.titleId}-${attempt}`,
          );
    if (!slug) throw new Error("The catalogue slug could not be allocated.");
    if (!(await tx.title.findUnique({ where: { slug }, select: { id: true } })))
      return slug;
  }
  throw new Error("The catalogue slug could not be allocated.");
}

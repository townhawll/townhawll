import type { Prisma } from "@townhawll/db/runtime-client";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import { normalizeName } from "@townhawll/integrations/normalization";

export const personNameKey = (value: string) =>
  normalizeName(value).normalize("NFKC").toLowerCase();

export function personAliases(name: string, aliases: readonly string[]) {
  const seen = new Set([personNameKey(name)]);
  return aliases.flatMap((value) => {
    const normalized = normalizeName(value);
    const normalizedKey = personNameKey(normalized);
    if (!normalizedKey || seen.has(normalizedKey)) return [];
    seen.add(normalizedKey);
    return [{ name: normalized, normalizedKey }];
  });
}

/** The provider identity constraint protects this path and concurrent title imports. */
export async function resolveCataloguePersonRecord(
  tx: Prisma.TransactionClient,
  person: PersonCandidate,
) {
  const mapping = {
    provider: person.identity.provider,
    providerPersonId: person.identity.id,
  };
  const existing = await tx.personProviderMapping.findUnique({
    where: { provider_providerPersonId: mapping },
    select: { personId: true },
  });
  if (existing) return { id: existing.personId, created: false };
  const known = <T>(
    field: { state: "known"; value: T } | { state: "missing" },
  ) => (field.state === "known" ? field.value : null);
  const birthday = known(person.birthday),
    deathday = known(person.deathday);
  const original = known(person.originalName);
  const { id } = await tx.person.create({
    data: {
      name: person.name,
      biography: known(person.biography),
      birthday: birthday ? new Date(birthday + "T00:00:00Z") : null,
      deathday: deathday ? new Date(deathday + "T00:00:00Z") : null,
      placeOfBirth: known(person.placeOfBirth),
      aliases: {
        create: personAliases(person.name, [
          ...(person.aliases ?? []),
          ...(original ? [original] : []),
        ]),
      },
      mappings: { create: mapping },
    },
    select: { id: true },
  });
  return { id, created: true };
}

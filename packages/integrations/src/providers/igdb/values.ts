import type { Provenance } from "../../contracts.ts";
import type { ProviderIdentity } from "../../identity.ts";

export { known, missing, field } from "../../candidate-fields.ts";
export {
  cleanText as clean,
  compactToken as key,
} from "../../normalization/text.ts";
type IgdbIdentity = Extract<ProviderIdentity, { provider: "IGDB" }>;
export function identity(
  entity: IgdbIdentity["entity"],
  id: number,
): IgdbIdentity {
  return { provider: "IGDB", entity, id: String(id) };
}
export function timestamp(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() <= 9999
    ? date.toISOString()
    : null;
}
export function provenance(
  id: ProviderIdentity,
  fetchedAt: string,
  updatedAt?: number | null,
): Provenance {
  return {
    identity: id,
    fetchedAt,
    sourceUpdatedAt: timestamp(updatedAt),
    sourceUrl:
      id.provider === "STEAM"
        ? `https://store.steampowered.com/app/${id.id}`
        : null,
  };
}

import {
  searchPublicCatalogue,
  type PublicSearchInput,
} from "@townhawll/content/public-discovery";
import { db } from "@townhawll/db";
import { searchPublicProfiles } from "@townhawll/profile/public-profile";

export async function searchPublic(input: PublicSearchInput) {
  const [catalogue, users] = await Promise.all([
    searchPublicCatalogue(db, input),
    searchPublicProfiles(db, input),
  ]);
  return { ...catalogue, users };
}

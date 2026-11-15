// Synthetic normalized provider evidence used only by editorial tests.
import { validFixture } from "../fixtures.ts";
import type { EditorialCandidateHandoff } from "../discovery-contracts.ts";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import { missing } from "./document.ts";
export function personFixture(id = "1234"): PersonCandidate {
  const provenance = handoff().candidate.title.mappings[0]!;
  return {
    identity: { provider: "TMDB", entity: "person", id },
    name: "Example Actor",
    originalName: missing,
    biography: missing,
    birthday: missing,
    deathday: missing,
    placeOfBirth: missing,
    media: missing,
    detailStatus: "NOT_REQUESTED",
    provenance: {
      ...provenance,
      identity: { provider: "TMDB", entity: "person", id },
    },
  };
}
export function handoff(
  type: "MOVIE" | "SERIES" | "GAME" = "MOVIE",
  id = "123",
): EditorialCandidateHandoff {
  return {
    version: 1,
    kind: "UNSAVED_EDITORIAL_CANDIDATE",
    generatedAt: "2026-10-24T10:00:00Z",
    candidate: validFixture(id, type, `Editorial fixture ${id}`).candidate,
    validation: { errors: [], warnings: [], missing: [] },
    duplicates: { exact: [], possible: [], truncated: false },
  };
}

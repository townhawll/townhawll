// Synthetic normalized credits; no live provider requests or canonical people.
import type { CreditCandidate } from "@townhawll/integrations/catalogue-candidates";
import { handoff, personFixture } from "./fixtures.ts";
import { editorialField } from "./document.ts";

export function contributorHandoff(
  type: "MOVIE" | "SERIES" | "GAME" = "MOVIE",
  rows: {
    id: string;
    job: string | null;
    type?: CreditCandidate["type"];
    episodes?: number;
    seriesEpisodes?: number;
    name?: string;
    order?: number | null;
    character?: string;
  }[] = [
    { id: "1", job: "Director" },
    { id: "2", job: "Screenplay" },
    { id: "3", job: "Executive Producer" },
    { id: "4", job: null, type: "CAST" },
  ],
  id = "123",
) {
  const source = handoff(type, id),
    candidate = source.candidate,
    provenance = candidate.title.mappings[0]!;
  candidate.people = [
    ...new Map(
      rows.map((row) => [
        row.id,
        { ...personFixture(row.id), name: row.name ?? `Person ${row.id}` },
      ]),
    ).values(),
  ];
  candidate.credits = editorialField(
    rows.map((row) => ({
      personIdentity: personFixture(row.id).identity,
      type: row.type ?? "CREW",
      job: row.job,
      department: null,
      characterName:
        row.type === "CAST" ? (row.character ?? "Character") : null,
      displayOrder:
        row.type === "CAST" ? (row.order === undefined ? 0 : row.order) : null,
      providerCreditId: null,
      episodeCount: row.episodes ?? null,
      ...(row.seriesEpisodes !== undefined
        ? { seriesEpisodeCount: row.seriesEpisodes }
        : {}),
      provenance,
    })),
    provenance,
  );
  return source;
}

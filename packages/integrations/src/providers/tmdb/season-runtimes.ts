import type { z } from "zod";
import type {
  SeasonCandidate,
  TitleDetailsCandidate,
} from "../../catalogue-candidates.ts";
import type { CandidateField, Provenance } from "../../contracts.ts";
import { exactCalendarDate } from "../../normalization/index.ts";
import type { seasonEpisodesSchema } from "./schemas.ts";

type SeasonEpisodes = z.infer<typeof seasonEpisodesSchema>;
const seasonRequestLimit = 4;

function average(values: number[], source: Provenance): CandidateField<number> {
  return {
    state: "known",
    value: Math.round(
      values.reduce((total, minutes) => total + minutes, 0) / values.length,
    ),
    certainty: "INFERRED",
    evidence: [
      `Arithmetic mean of ${values.length} released regular episodes with TMDB runtimes.`,
    ],
    provenance: source,
  };
}

function episodeMinutes(
  season: SeasonCandidate,
  detail: SeasonEpisodes,
  today: string,
) {
  if (
    String(detail.id) !== season.identity.id ||
    detail.season_number !== season.seasonNumber
  )
    return [];
  const episodes = detail.episodes;
  if (
    season.episodeCount.state !== "known" ||
    episodes.length !== season.episodeCount.value ||
    new Set(episodes.map(({ episode_number }) => episode_number)).size !==
      episodes.length ||
    episodes.some(
      (episode) =>
        episode.season_number !== season.seasonNumber ||
        (episode.show_id !== undefined &&
          String(episode.show_id) !== season.seriesIdentity.id),
    )
  )
    return [];
  const regular = episodes.filter(
    (episode) =>
      episode.episode_number > 0 &&
      !/^specials?$/iu.test(episode.episode_type?.trim() ?? ""),
  );
  const values = regular.flatMap(({ air_date, runtime }) => {
    const date = exactCalendarDate(air_date);
    return date && date < today && runtime && runtime > 0 ? [runtime] : [];
  });
  return values.length === regular.length ? values : [];
}

export async function addSeasonRuntimes(
  candidate: TitleDetailsCandidate,
  fetchSeason: (season: SeasonCandidate) => Promise<SeasonEpisodes | null>,
) {
  const { seasons, title } = candidate;
  if (title.type !== "SERIES" || seasons.state !== "known") return;
  const today = seasons.provenance.fetchedAt.slice(0, 10);
  const regular = seasons.value.filter((season) => season.seasonNumber > 0);
  const sampled = regular
    .filter(
      ({ airDate, episodeCount }) =>
        airDate.state === "known" &&
        airDate.value < today &&
        episodeCount.state === "known" &&
        episodeCount.value > 0,
    )
    .sort((a, b) => b.seasonNumber - a.seasonNumber)
    .slice(0, seasonRequestLimit);
  const coverage = await Promise.all(
    sampled.map(async (season) => {
      const detail = await fetchSeason(season);
      return {
        season,
        minutes: detail ? episodeMinutes(season, detail, today) : [],
      };
    }),
  );
  const observations = new Map(
    coverage
      .filter(({ minutes }) => minutes.length)
      .map(({ season, minutes }) => [season.identity.id, minutes]),
  );
  candidate.seasons = {
    ...seasons,
    value: seasons.value.map((season) => {
      const minutes = observations.get(season.identity.id);
      return minutes
        ? {
            ...season,
            averageEpisodeRuntime: average(minutes, season.provenance),
          }
        : season;
    }),
  };
  if (
    regular.length &&
    observations.size === regular.length &&
    title.metadata.numberOfSeasons.state === "known" &&
    regular.length === title.metadata.numberOfSeasons.value &&
    new Set(regular.map(({ seasonNumber }) => seasonNumber)).size ===
      regular.length
  ) {
    title.metadata.averageEpisodeRuntime = average(
      [...observations.values()].flat(),
      seasons.provenance,
    );
  }
}

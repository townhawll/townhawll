import type {
  CreditCandidate,
  PersonCandidate,
} from "@townhawll/integrations/catalogue-candidates";
import {
  providerIdentityKey,
  type ProviderIdentity,
} from "@townhawll/integrations/identity";
import type { EditorialCandidate } from "./contracts.ts";

export interface FeaturedContributorMember {
  person: PersonCandidate;
  credits: CreditCandidate[];
}
export interface FeaturedContributorRecommendation extends FeaturedContributorMember {
  reason: string;
}
const job = (credit: CreditCandidate) =>
  (credit.job ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, " ");
const director = (role: string) =>
  ["director", "co director", "series director"].includes(role);
const writer = (role: string) =>
  ["screenplay", "screenwriter", "teleplay", "writer"].includes(role);
const story = (role: string) =>
  ["story", "story by", "original story"].includes(role);
const showrunner = (role: string) =>
  ["showrunner", "show runner"].includes(role);
const seriesWriter = (role: string) =>
  ["series writer", "head writer"].includes(role);
const creator = (credit: CreditCandidate) =>
  credit.type === "CREATOR" || job(credit) === "creator";

/** Full credits remain intact. Membership and ordering are separate editorial choices. */
function availableContributors(
  candidate: EditorialCandidate,
  cast: boolean,
): FeaturedContributorMember[] {
  if (candidate.title.type === "GAME") return [];
  const people = new Map(
    candidate.people.map((person) => [
      providerIdentityKey(person.identity),
      person,
    ]),
  );
  const members = new Map<string, FeaturedContributorMember>();
  for (const credit of candidate.credits.state === "known"
    ? candidate.credits.value
    : []) {
    if ((credit.type === "CAST") !== cast) continue;
    const key = providerIdentityKey(credit.personIdentity),
      person = people.get(key);
    if (!person?.name.trim()) continue;
    const member = members.get(key) ?? { person, credits: [] };
    member.credits.push(credit);
    members.set(key, member);
  }
  return [...members.values()];
}

export const availableFeaturedCrew = (candidate: EditorialCandidate) =>
  availableContributors(candidate, false);
export const availableFeaturedCast = (candidate: EditorialCandidate) =>
  availableContributors(candidate, true);

export function selectedFeaturedCrew(
  candidate: EditorialCandidate,
  selection: readonly ProviderIdentity[] = [],
) {
  return selectedContributors(availableFeaturedCrew(candidate), selection);
}
export function selectedFeaturedCast(
  candidate: EditorialCandidate,
  selection: readonly ProviderIdentity[] = [],
) {
  return selectedContributors(availableFeaturedCast(candidate), selection);
}
function selectedContributors(
  available: FeaturedContributorMember[],
  selection: readonly ProviderIdentity[],
) {
  const members = new Map(
    available.map((member) => [
      providerIdentityKey(member.person.identity),
      member,
    ]),
  );
  return selection.flatMap((identity) => {
    const member = members.get(providerIdentityKey(identity));
    return member ? [member] : [];
  });
}

/** Movie billing and series role participation affect only the shortlist, never full credits. */
export function recommendFeaturedCast(candidate: EditorialCandidate) {
  const recommendations: FeaturedContributorRecommendation[] = [],
    warnings: string[] = [];
  if (candidate.title.type === "GAME") return { recommendations, warnings };
  const series = candidate.title.type === "SERIES";
  const totalField =
    candidate.title.type === "SERIES"
      ? candidate.title.metadata.numberOfEpisodes
      : null;
  const total =
    totalField?.state === "known" && totalField.value > 0
      ? totalField.value
      : null;
  const rows = availableFeaturedCast(candidate).flatMap((member, index) => {
    const credits = member.credits.filter(
      (credit) =>
        providerIdentityKey(credit.provenance.identity) ===
        providerIdentityKey(candidate.title.identity),
    );
    if (!credits.length) return [];
    const billing = credits.flatMap((credit) =>
      credit.displayOrder === null ? [] : [credit.displayOrder],
    );
    const counts = credits.flatMap((credit) =>
      credit.episodeCount !== null &&
      credit.episodeCount > 0 &&
      (total === null || credit.episodeCount <= total)
        ? [credit.episodeCount]
        : [],
    );
    const longestRole = counts.length ? Math.max(...counts) : null;
    const reportedTotals = new Set(
      credits.flatMap((credit) =>
        credit.provenance.identity.provider === "TMDB" &&
        credit.seriesEpisodeCount !== undefined
          ? [credit.seriesEpisodeCount]
          : [],
      ),
    );
    const reported = reportedTotals.values().next().value;
    const aggregate =
      series &&
      reportedTotals.size === 1 &&
      reported !== undefined &&
      reported > 0 &&
      reported >= (longestRole ?? 0) &&
      (total === null || reported <= total)
        ? reported
        : null;
    // Person-level participation spans alias credits. Role counts are never added together.
    return [
      {
        member,
        index,
        order: billing.length ? Math.min(...billing) : null,
        participation: aggregate ?? longestRole,
        aggregate: aggregate !== null,
      },
    ];
  });
  const reliable =
    series && rows.filter((row) => row.participation !== null).length >= 2;
  const maximum = Math.max(1, ...rows.map((row) => row.participation ?? 0));
  const score = (row: (typeof rows)[number]) => {
    const billing = 1 / (1 + (row.order ?? 10000) / 2);
    if (row.participation === null) return 0.5 * billing;
    const coverage = row.participation / maximum;
    // Once participation is substantial, modest gaps matter less than lead billing.
    return 0.75 * Math.min(coverage / 0.8, 1) + 0.25 * billing;
  };
  rows.sort(
    (a, b) =>
      (reliable ? score(b) - score(a) : 0) ||
      (a.order ?? Infinity) - (b.order ?? Infinity) ||
      (reliable ? (b.participation ?? 0) - (a.participation ?? 0) : 0) ||
      a.index - b.index,
  );
  for (const row of rows.slice(0, series ? 15 : 12))
    recommendations.push({
      ...row.member,
      reason: reliable
        ? row.participation === null
          ? "Provider billing only; episode participation is unavailable."
          : `${row.participation} credited episodes (${row.aggregate ? "provider person total" : "longest credited role"}) balanced with provider billing.`
        : "Provider billing order; original credit order breaks missing or tied billing.",
    });
  if (series && rows.length && !reliable)
    warnings.push(
      "Participation counts are incomplete. Cast recommendations use provider billing.",
    );
  return { recommendations, warnings };
}

/** Recommendations use normalized, title-specific provider credits, never popularity or an LLM. */
export function recommendFeaturedCrew(candidate: EditorialCandidate) {
  const recommendations: FeaturedContributorRecommendation[] = [],
    warnings: string[] = [];
  if (candidate.title.type === "GAME") return { recommendations, warnings };
  const members = new Map(
    availableFeaturedCrew(candidate).map((member) => [
      providerIdentityKey(member.person.identity),
      member,
    ]),
  );
  const verified = (
    candidate.credits.state === "known" ? candidate.credits.value : []
  ).flatMap((credit) => {
    const member = members.get(providerIdentityKey(credit.personIdentity));
    return member &&
      credit.type !== "CAST" &&
      providerIdentityKey(credit.provenance.identity) ===
        providerIdentityKey(candidate.title.identity)
      ? [{ member, credit }]
      : [];
  });
  const selected = new Set<string>();
  const add = (
    row: (typeof verified)[number],
    reason: string,
    maximum = Infinity,
  ) => {
    const key = providerIdentityKey(row.member.person.identity);
    if (selected.has(key) || selected.size >= maximum) return;
    selected.add(key);
    recommendations.push({ ...row.member, reason });
  };
  if (candidate.title.type === "MOVIE") {
    for (const row of verified.filter(({ credit }) => director(job(credit))))
      add(row, "Credited movie director; co-directors are retained.");
    const writers = verified
      .filter(({ credit }) => writer(job(credit)))
      .sort(
        (a, b) =>
          Number(job(a.credit) === "writer") -
          Number(job(b.credit) === "writer"),
      );
    for (const row of writers)
      add(
        row,
        "Credited screenplay/writing contributor; co-writers are retained.",
      );
    if (!writers.length)
      for (const row of verified.filter(({ credit }) => story(job(credit))))
        add(
          row,
          "Story credit used because no screenplay/writer credit was supplied.",
          4,
        );
    for (const row of verified.filter(({ credit }) => creator(credit)))
      add(row, "Explicit provider creator credit.", 4);
  } else {
    const leaders = verified
      .filter(({ credit }) => creator(credit) || showrunner(job(credit)))
      .sort((a, b) => Number(!creator(a.credit)) - Number(!creator(b.credit)));
    for (const row of leaders)
      add(
        row,
        creator(row.credit)
          ? "Verified series creator."
          : "Explicit showrunner credit; not inferred from production roles.",
      );
    for (const row of verified.filter(({ credit }) =>
      seriesWriter(job(credit)),
    ))
      add(row, "Explicit series-level writing credit.", 3);
    if (!leaders.length) {
      for (const row of verified.filter(
        ({ credit }) => job(credit) === "series director",
      ))
        add(
          row,
          "Explicit series director credit; no creator/showrunner was supplied.",
          3,
        );
      const totalField = candidate.title.metadata.numberOfEpisodes;
      const total =
        totalField.state === "known" && totalField.value > 0
          ? totalField.value
          : null;
      if (!selected.size && total !== null) {
        // Never sum distinct jobs/roles: duplicate episode appearances are not new episodes.
        const coverage = (credit: CreditCandidate) =>
          credit.episodeCount !== null &&
          credit.episodeCount > 0 &&
          credit.episodeCount <= total
            ? credit.episodeCount
            : 0;
        const writers = verified.filter(
          ({ credit }) =>
            writer(job(credit)) && coverage(credit) >= Math.max(2, total * 0.5),
        );
        const fallback = writers.length
          ? writers
          : verified.filter(
              ({ credit }) =>
                job(credit) === "director" &&
                coverage(credit) >= Math.max(2, total * 0.75),
            );
        for (const row of fallback.sort(
          (a, b) => coverage(b.credit) - coverage(a.credit),
        ))
          add(
            row,
            `Credited on ${coverage(row.credit)}/${total} episodes; coverage fallback, not a showrunner designation.`,
            2,
          );
      }
      warnings.push(
        selected.size
          ? "No creator/showrunner supplied. Review the series-role or episode-coverage recommendations."
          : "No verified series leadership or sufficient coverage supplied. Choose manually from the full credits.",
      );
    }
  }
  const maximum = candidate.title.type === "MOVIE" ? 4 : 3;
  if (recommendations.length > maximum)
    warnings.push(
      `More than ${maximum} contributors retained to preserve credited co-directors, co-writers or series leaders.`,
    );
  return { recommendations, warnings };
}

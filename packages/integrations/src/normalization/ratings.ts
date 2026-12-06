import { z } from "zod";

import { known, missing } from "../candidate-fields.ts";
import {
  ageRatingSelectionSchema,
  certificationSchema,
  type CandidateField,
} from "../contracts.ts";
import { providerIdentityKey } from "../identity.ts";
import { cleanText, normalizeCountryCode } from "./text.ts";

type Certification = z.infer<typeof certificationSchema>;
type Selection = z.infer<typeof ageRatingSelectionSchema>;
type Bucket = Selection["normalizedAgeRating"];
type Kind = "MOVIE" | "SERIES" | "GAME";
const market = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/)
  .transform((value) =>
    value.toUpperCase() === "UK" ? "GB" : value.toUpperCase(),
  )
  .refine((value) => !["XX", "ZZ", "EU"].includes(value));
export const normalizationPolicySchema = z.strictObject({
  preferredMarket: market.nullable().optional(),
  fallbackMarkets: z.array(market).max(20).optional(),
});
export type NormalizationPolicy = z.input<typeof normalizationPolicySchema>;
export function validateNormalizationPolicy(
  value: unknown = {},
): NormalizationPolicy {
  const result = normalizationPolicySchema.safeParse(value);
  if (!result.success)
    throw new Error("Invalid catalogue normalization policy.");
  return result.data;
}

const systems = new Map([
  ["MPA", "MPA"],
  ["MPAA", "MPA"],
  ["MOTIONPICTUREASSOCIATION", "MPA"],
  ["CBFC", "CBFC"],
  ["INOTT", "IN_OTT"],
  ["CENTRALBOARDOFFILMCERTIFICATION", "CBFC"],
  ["USTV", "US_TV"],
  ["TVPARENTALGUIDELINES", "US_TV"],
  ["BBFC", "BBFC"],
  ["ESRB", "ESRB"],
  ["PEGI", "PEGI"],
  ["CERO", "CERO"],
  ["USK", "USK"],
  ["GRAC", "GRAC"],
  ["CLASSIND", "CLASS_IND"],
  ["ACB", "ACB"],
  ["FSK", "FSK"],
]);
const gameBoards = new Set([
  "ESRB",
  "PEGI",
  "CERO",
  "USK",
  "GRAC",
  "CLASS_IND",
  "ACB",
]);
const screenBoards = new Set([
  "MPA",
  "CBFC",
  "IN_OTT",
  "US_TV",
  "BBFC",
  "ACB",
  "FSK",
]);
const ratingBoards = (kind: Kind) =>
  kind === "GAME" ? gameBoards : screenBoards;
const authority = (value: string) =>
  systems.get(value.toUpperCase().replace(/[\s_.-]+/g, "")) ?? null;

const indianBuckets = new Map<string, Bucket>([
  ["U", "3+"],
  ["UA7+", "7+"],
  ["UA13+", "13+"],
  ["UA16+", "16+"],
  ["A", "18+"],
]);
/** Explicit labels only, ordered by strictness within each system. */
const buckets: ReadonlyMap<string, ReadonlyMap<string, Bucket>> = new Map([
  [
    "MPA",
    new Map<string, Bucket>([
      ["G", "3+"],
      ["PG", "7+"],
      ["PG13", "13+"],
      ["R", "18+"],
      ["NC17", "18+"],
    ]),
  ],
  ["CBFC", indianBuckets],
  ["IN_OTT", indianBuckets],
  [
    "US_TV",
    new Map<string, Bucket>([
      ["TVY", "3+"],
      ["TVY7", "7+"],
      ["TVY7FV", "7+"],
      ["TVG", "3+"],
      ["TVPG", "7+"],
      ["TV14", "16+"],
      ["TVMA", "18+"],
    ]),
  ],
  [
    "BBFC",
    new Map<string, Bucket>([
      ["U", "3+"],
      ["PG", "7+"],
      ["12A", "13+"],
      ["12", "13+"],
      ["15", "16+"],
      ["18", "18+"],
      ["R18", "18+"],
    ]),
  ],
  [
    "ESRB",
    new Map<string, Bucket>([
      ["EC", "3+"],
      ["EARLYCHILDHOOD", "3+"],
      ["E", "3+"],
      ["EVERYONE", "3+"],
      ["E10", "13+"],
      ["E10+", "13+"],
      ["EVERYONE10+", "13+"],
      ["T", "13+"],
      ["TEEN", "13+"],
      ["M", "18+"],
      ["MATURE17+", "18+"],
      ["AO", "18+"],
      ["ADULTSONLY18+", "18+"],
    ]),
  ],
  [
    "PEGI",
    new Map<string, Bucket>([
      ["3", "3+"],
      ["7", "7+"],
      ["12", "13+"],
      ["16", "16+"],
      ["18", "18+"],
    ]),
  ],
  [
    "CERO",
    new Map<string, Bucket>([
      ["A", "3+"],
      ["B", "13+"],
      ["C", "16+"],
      ["D", "18+"],
      ["Z", "18+"],
    ]),
  ],
  [
    "USK",
    new Map<string, Bucket>([
      ["0", "3+"],
      ["6", "7+"],
      ["12", "13+"],
      ["16", "16+"],
      ["18", "18+"],
    ]),
  ],
  [
    "GRAC",
    new Map<string, Bucket>([
      ["ALL", "3+"],
      ["12", "13+"],
      ["15", "16+"],
      ["18", "18+"],
    ]),
  ],
  [
    "CLASS_IND",
    new Map<string, Bucket>([
      ["L", "3+"],
      ["10", "13+"],
      ["12", "13+"],
      ["14", "16+"],
      ["16", "16+"],
      ["18", "18+"],
    ]),
  ],
  [
    "ACB",
    new Map<string, Bucket>([
      ["G", "3+"],
      ["PG", "7+"],
      ["M", "16+"],
      ["MA15+", "16+"],
      ["MA15", "16+"],
      ["R18+", "18+"],
      ["R18", "18+"],
      ["X18+", "18+"],
    ]),
  ],
  [
    "FSK",
    new Map<string, Bucket>([
      ["0", "3+"],
      ["6", "7+"],
      ["12", "13+"],
      ["16", "16+"],
      ["18", "18+"],
    ]),
  ],
]);
/** Supported labels from the same rules used by catalogue normalization. */
export function ageRatingMappings(kind: Kind) {
  return [...buckets]
    .filter(([system]) => ratingBoards(kind).has(system))
    .map(([system, labels]) => ({ system, labels: [...labels] }));
}

function label(value: string, system: string): string {
  const cleaned = value
    .trim()
    .toUpperCase()
    .replace(/[\s_.-]+/g, "");
  return system === "CBFC" || system === "IN_OTT"
    ? cleaned.replace(/^U\/A/, "UA")
    : cleaned;
}
export function normalizeCertification(
  certification: Certification,
  kind: Kind,
): { system: string; bucket: Bucket; systemInferred: boolean } | null {
  const providedSystem = cleanText(certification.system);
  let system = providedSystem ? authority(providedSystem) : null;
  if (providedSystem && !system) return null;
  if (!providedSystem) {
    const country = normalizeCountryCode(certification.country);
    // Region/domain establishes a narrowly supported context; raw system is never overwritten.
    if (kind !== "GAME")
      system =
        new Map([
          ["US", kind === "MOVIE" ? "MPA" : "US_TV"],
          ["IN", kind === "MOVIE" ? "CBFC" : "IN_OTT"],
          ["GB", "BBFC"],
          ["AU", "ACB"],
          ["DE", "FSK"],
        ]).get(country ?? "") ?? null;
  }
  if (!system || !ratingBoards(kind).has(system)) return null;
  const bucket = buckets
    .get(system)
    ?.get(label(certification.certification, system));
  return bucket ? { system, bucket, systemInferred: !providedSystem } : null;
}
const severity = new Map<Bucket, number>([
  ["3+", 0],
  ["7+", 1],
  ["13+", 2],
  ["16+", 3],
  ["18+", 4],
]);
const screenMarkets = ["IN", "US", "GB", "AU", "DE"];
const gameAuthorities = ["ESRB", "PEGI", "USK", "ACB", "CERO"];
const pegiMarkets = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LT LU MT NL NO PL PT RO SK SI ES SE CH GB".split(
    " ",
  ),
);
function marketRank(
  original: Certification,
  system: string,
  market: string,
): number | null {
  const country = normalizeCountryCode(original.country);
  if (country) return country === market ? 0 : null;
  const associations = new Map([
    ["CBFC", ["IN"]],
    ["IN_OTT", ["IN"]],
    ["MPA", ["US"]],
    ["US_TV", ["US"]],
    ["BBFC", ["GB"]],
    ["FSK", ["DE"]],
    ["ESRB", ["US", "CA"]],
    ["CERO", ["JP"]],
    ["USK", ["DE"]],
    ["GRAC", ["KR"]],
    ["CLASS_IND", ["BR"]],
    ["ACB", ["AU"]],
  ]);
  return (system === "PEGI" && pegiMarkets.has(market)) ||
    associations.get(system)?.includes(market)
    ? 1
    : null;
}
export function selectAgeRating(
  certifications: CandidateField<Certification[]>,
  kind: Kind,
  policy: NormalizationPolicy = {},
): CandidateField<Selection> {
  const options = validateNormalizationPolicy(policy);
  if (certifications.state === "missing") return certifications;
  const candidates = certifications.value.flatMap((original) => {
    const normalized = normalizeCertification(original, kind);
    return normalized ? [{ original, ...normalized }] : [];
  });
  if (!candidates.length)
    return missing(
      certifications.value.length ? "UNSUPPORTED" : "NOT_PROVIDED",
    );
  const markets = [
    ...new Set([
      ...(options.preferredMarket ? [options.preferredMarket] : []),
      ...(options.fallbackMarkets ?? []),
    ]),
  ];
  let eligible = candidates;
  let preference: string | undefined;
  if (kind === "GAME" && !markets.length) {
    const system = gameAuthorities.find((authority) =>
      candidates.some((candidate) => candidate.system === authority),
    );
    if (system) {
      eligible = candidates.filter((candidate) => candidate.system === system);
      preference = `Used preferred game rating authority ${system}.`;
    }
  }
  for (const market of markets.length
    ? markets
    : kind === "GAME"
      ? []
      : screenMarkets) {
    const matches = candidates.flatMap((candidate) => {
      const rank = marketRank(candidate.original, candidate.system, market);
      return rank === null ? [] : [{ candidate, rank }];
    });
    if (!matches.length) continue;
    const rank = Math.min(...matches.map((value) => value.rank));
    eligible = matches
      .filter((value) => !markets.length || value.rank === rank)
      .map((value) => value.candidate);
    preference = `Used preferred market ${market}${rank === 1 ? " through its rating authority; country remains provider-supplied" : ""}.`;
    break;
  }
  function stableKey(value: (typeof candidates)[number]): string {
    const original = value.original;
    return JSON.stringify([
      original.country,
      value.system,
      original.certification,
      providerIdentityKey(original.provenance.identity),
      original.sourceReleaseDate,
      original.releaseType,
      original.note,
      original.languageCode,
      original.provenance.fetchedAt,
      original.provenance.sourceUpdatedAt,
      original.provenance.sourceUrl,
    ]);
  }
  const selected = [...eligible].sort((a, b) => {
    const order = (severity.get(b.bucket) ?? 0) - (severity.get(a.bucket) ?? 0);
    if (order) return order;
    if (a.system !== b.system) return a.system < b.system ? -1 : 1;
    const labels = [...(buckets.get(a.system)?.keys() ?? [])];
    const strictness =
      labels.indexOf(label(b.original.certification, b.system)) -
      labels.indexOf(label(a.original.certification, a.system));
    if (strictness) return strictness;
    const left = stableKey(a),
      right = stableKey(b);
    return left < right ? -1 : left > right ? 1 : 0;
  })[0];
  if (!selected) return missing("UNSUPPORTED");
  return {
    ...known(
      {
        normalizedAgeRating: selected.bucket,
        effectiveCertification: selected.original.certification.trim(),
        effectiveCertificationSystem: selected.system,
        effectiveCertificationCountry: selected.original.country,
        source: "AUTOMATIC" as const,
        ...(!preference ? { reviewRecommended: true } : {}),
      },
      selected.original.provenance,
    ),
    certainty: "INFERRED",
    evidence: [
      preference ??
        "No preferred market or authority matched. Review the strictest supported fallback.",
      `Mapped ${selected.system} classification to TownHawll's display bucket; the highest bucket wins conflicts within the chosen market.`,
      ...(selected.systemInferred
        ? [
            "Rating authority inferred from the title type and provider region; raw system remains unchanged.",
          ]
        : []),
    ],
  };
}

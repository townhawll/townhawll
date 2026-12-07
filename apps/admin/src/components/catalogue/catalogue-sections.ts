import type { CatalogueEditor } from "@townhawll/content/catalogue-editor";
import {
  isValueList,
  parseRelease,
  type EditableRow,
  type Field,
  type Values,
} from "./catalogue-fields";

export const tabs = [
  "Overview",
  "Classification",
  "People",
  "Relationships",
  "Releases",
  "Media",
] as const;
export type Tab = (typeof tabs)[number];
type SectionKey = Exclude<
  keyof CatalogueEditor,
  | "id"
  | "slug"
  | "type"
  | "revision"
  | "publicationStatus"
  | "reviewStatus"
  | "ageRatingSource"
  | "blockers"
  | "incomingRelations"
>;
export type Section = {
  key: SectionKey;
  title: string;
  fields: readonly Field[];
  add?: string;
  ids?: boolean;
  only?: CatalogueEditor["type"];
};

const list = (
  key: string,
  label: string,
  items: string,
  required = false,
): Field => ({ key, label, options: items.split(" "), required });
const numeric = (key: string, label: string): Field => ({
  key,
  label,
  kind: "number",
});
const codes = (key: string, label: string): Field => ({
  key,
  label,
  kind: "codes",
});
const entity = (
  key: string,
  label: string,
  entity: NonNullable<Field["entity"]>,
  nameKey: string,
): Field => ({ key, label, entity, nameKey, required: true });
const status = (items: string) => list("status", "Release status", items, true);
const languages = [
  { key: "originalLanguageCode", label: "Original language code" },
  codes("dubbedLanguageCodes", "Dubbed language codes"),
];
const gameStatus = "UNKNOWN RELEASED UPCOMING DELAYED CANCELLED EARLY_ACCESS";
const release = {
  key: "release",
  label: "Release date or year",
  kind: "release",
} as const;

export const sections: Record<Tab, readonly Section[]> = {
  Overview: [
    {
      key: "details",
      title: "Title details",
      fields: [
        { key: "title", label: "Title", required: true },
        { key: "originalTitle", label: "Original title" },
        release,
        { key: "isAnime", label: "Anime", kind: "checkbox" },
        { key: "overview", label: "Overview", kind: "long" },
      ],
    },
    {
      key: "aliases",
      title: "Alternate titles",
      add: "Add alternate title",
      fields: [
        { key: "name", label: "Alternate title", required: true },
        { key: "languageCode", label: "Language code" },
      ],
    },
    {
      key: "rating",
      title: "Age rating",
      fields: [
        list("normalizedAgeRating", "TownHawll rating", "3+ 7+ 13+ 16+ 18+"),
        { key: "effectiveCertification", label: "Effective certification" },
        {
          key: "effectiveCertificationCountry",
          label: "Certification country code",
        },
        { key: "effectiveCertificationSystem", label: "Certification system" },
      ],
    },
  ],
  Classification: [
    {
      key: "genres",
      title: "Genres",
      ids: true,
      add: "Add genre",
      fields: [entity("id", "Genre", "genre", "name")],
    },
    {
      key: "keywords",
      title: "Discovery keywords",
      ids: true,
      add: "Add keyword",
      fields: [entity("id", "Keyword", "keyword", "name")],
    },
  ],
  People: [
    {
      key: "credits",
      title: "Credits",
      add: "Add contributor",
      fields: [
        entity("personId", "Person", "person", "personName"),
        list("type", "Credit type", "CAST CREW CREATOR", true),
        { key: "characterName", label: "Character" },
        { key: "job", label: "Job" },
        { key: "department", label: "Department" },
        numeric("displayOrder", "Billing order"),
        numeric("featuredOrder", "Featured order"),
      ],
    },
    {
      key: "companies",
      title: "Companies and networks",
      add: "Add company",
      fields: [
        entity("companyId", "Company", "company", "companyName"),
        list(
          "role",
          "Role",
          "PRODUCTION_COMPANY STUDIO NETWORK DEVELOPER PUBLISHER",
          true,
        ),
      ],
    },
  ],
  Relationships: [
    {
      key: "franchises",
      title: "Franchises and collections",
      ids: true,
      add: "Add franchise",
      fields: [entity("id", "Franchise", "franchise", "name")],
    },
    {
      key: "relations",
      title: "Related catalogue titles",
      add: "Add relationship",
      fields: [
        entity("targetTitleId", "Target title", "title", "targetTitleName"),
        list(
          "type",
          "Relationship from this title",
          "RELATED SEQUEL PREQUEL SPIN_OFF REBOOT ADAPTATION DLC EXPANSION STANDALONE_EXPANSION EDITION REMAKE REMASTER",
          true,
        ),
      ],
    },
  ],
  Releases: [
    {
      key: "movie",
      title: "Movie metadata",
      only: "MOVIE",
      fields: [
        status(
          "UNKNOWN PLANNED IN_PRODUCTION POST_PRODUCTION RELEASED CANCELED",
        ),
        numeric("runtimeMinutes", "Runtime in minutes"),
        ...languages,
        codes("productionCountryCodes", "Production country codes"),
      ],
    },
    {
      key: "series",
      title: "Series metadata",
      only: "SERIES",
      fields: [
        status("UNKNOWN RETURNING ENDED CANCELED IN_PRODUCTION PLANNED"),
        { key: "lastAirDate", label: "Last air date", kind: "date" },
        numeric("averageEpisodeRuntime", "Average episode runtime in minutes"),
        numeric("numberOfSeasons", "Season count"),
        numeric("numberOfEpisodes", "Episode count"),
        ...languages,
        codes("originCountryCodes", "Origin country codes"),
      ],
    },
    {
      key: "seasons",
      title: "Seasons",
      only: "SERIES",
      add: "Add season",
      fields: [
        numeric("seasonNumber", "Season number"),
        { key: "name", label: "Season name" },
        { key: "airDate", label: "Air date", kind: "date" },
        numeric("episodeCount", "Episode count"),
      ],
    },
    {
      key: "game",
      title: "Game metadata",
      only: "GAME",
      fields: [
        list("releaseStatus", "Release status", gameStatus, true),
        list(
          "gameType",
          "Game type",
          "MAIN_GAME DLC EXPANSION STANDALONE_EXPANSION REMAKE REMASTER EDITION BUNDLE OTHER",
          true,
        ),
        { key: "primaryLanguageCode", label: "Primary language code" },
        codes("audioLanguageCodes", "Audio language codes"),
        {
          ...list(
            "modes",
            "Game modes",
            "SINGLE_PLAYER MULTIPLAYER CO_OP MMO SPLIT_SCREEN",
          ),
          kind: "options",
        },
      ],
    },
    {
      key: "platforms",
      title: "Platform releases",
      only: "GAME",
      add: "Add platform",
      fields: [
        entity("platformId", "Platform", "platform", "platformName"),
        release,
        list("releaseStatus", "Release status", gameStatus),
      ],
    },
    {
      key: "completion",
      title: "Completion times",
      only: "GAME",
      fields: [
        numeric("mainStoryMinutes", "Main story · minutes"),
        numeric("mainPlusExtraMinutes", "Main and extras · minutes"),
        numeric("completionistMinutes", "Completionist · minutes"),
      ],
    },
    {
      key: "requirements",
      title: "System requirements",
      only: "GAME",
      add: "Add requirements",
      fields: [
        list("platform", "Operating system", "WINDOWS MACOS LINUX", true),
        list("tier", "Tier", "MINIMUM RECOMMENDED", true),
        { key: "os", label: "OS version" },
        { key: "cpu", label: "Processor" },
        { key: "gpu", label: "Graphics" },
        numeric("ramMb", "RAM · MB"),
        numeric("storageMb", "Storage · MB"),
        { key: "directX", label: "DirectX" },
        { key: "additionalNotes", label: "Notes", kind: "long" },
      ],
    },
    {
      key: "availability",
      title: "Where to watch",
      add: "Add watch provider",
      fields: [
        entity(
          "watchProviderId",
          "Provider",
          "watchProvider",
          "watchProviderName",
        ),
        { key: "regionCode", label: "Region code", required: true },
        list("accessType", "Access", "SUBSCRIPTION FREE ADS RENT BUY"),
        { key: "watchUrl", label: "Watch URL" },
      ],
    },
  ],
  Media: [
    {
      key: "videos",
      title: "Videos",
      add: "Add video",
      fields: [
        list("platform", "Platform", "YouTube Vimeo", true),
        { key: "externalKey", label: "Video ID", required: true },
        list("type", "Type", "TRAILER TEASER GAMEPLAY OTHER", true),
        { key: "name", label: "Label" },
        { key: "languageCode", label: "Language code" },
        { key: "official", label: "Official", kind: "boolean" },
        { key: "selected", label: "Include on title", kind: "checkbox" },
        { key: "isPrimary", label: "Primary video", kind: "checkbox" },
      ],
    },
  ],
};

function valueFor(field: Field, data: Values) {
  const value = data[field.key];
  if (field.kind === "checkbox") return value === true;
  if (field.kind === "number")
    return value === "" || value == null ? null : Number(value);
  if (field.kind === "release")
    return typeof value === "string" ? parseRelease(value) : (value ?? null);
  if (field.kind === "options") return isValueList(value) ? value : [];
  if (field.kind === "codes")
    return typeof value === "string"
      ? [
          ...new Set(
            value
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        ]
      : (value ?? []);
  if (field.kind === "boolean") return value ?? null;
  return value === "" || value === undefined ? null : value;
}

export function serializeFields(fields: readonly Field[], data: Values) {
  return Object.fromEntries(
    fields.map((field) => [field.key, valueFor(field, data)]),
  );
}

export function sectionValue(section: Section, state: Values | EditableRow[]) {
  if (!Array.isArray(state)) return serializeFields(section.fields, state);
  if (section.ids) return state.map((row) => row.values.id);
  return state.map(({ values }) => ({
    ...(values.id && { id: values.id }),
    ...serializeFields(section.fields, values),
  }));
}

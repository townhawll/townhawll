import type { CatalogueEditor } from "@townhawll/content/catalogue-editor";
import { gameContentTab } from "../game-content/game-content-client";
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
  gameContentTab,
  "Releases",
  "Media",
] as const;
export type Tab = (typeof tabs)[number];
export const tabDescriptions: Record<Tab, string> = {
  Overview:
    "Edit the displayed title, synopsis, original release date and age rating.",
  Classification:
    "Select genres and keywords that help people discover this title.",
  People:
    "Manage credited people and companies, and choose which contributors to feature.",
  Relationships:
    "Connect this title to a franchise or to other titles in the catalogue.",
  [gameContentTab]:
    "Manage technical versions, commercial editions and add-ons that share this game's community page.",
  Releases:
    "Manage release information, technical details and regional availability.",
  Media: "Manage artwork and choose the videos shown on the public title page.",
};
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
  | "posterUrl"
  | "posterPending"
  | "people"
>;
export type Section = {
  key: SectionKey;
  title: string;
  description?: string;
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
const choices = (key: string, label: string, items: string): Field => ({
  ...list(key, label, items, true),
  kind: "choices",
});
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
        {
          key: "title",
          label: "Title",
          required: true,
          help: "The name shown in the catalogue.",
        },
        {
          key: "originalTitle",
          label: "Original title",
          help: "The title in its original language, when different.",
        },
        release,
        {
          key: "isAnime",
          label: "Anime",
          kind: "checkbox",
          help: "Enable for anime titles. Some genres and keywords require this.",
        },
        { key: "overview", label: "Overview", kind: "long" },
      ],
    },
    {
      key: "aliases",
      title: "Alternate titles",
      description:
        "Add names used in other regions or languages so people can find this title.",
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
        {
          key: "effectiveCertification",
          label: "Source certification",
          help: "The original rating code, such as PG-13 or PEGI 16.",
        },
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
      fields: [],
    },
    {
      key: "keywords",
      title: "Discovery keywords",
      description:
        "Add specific themes, settings or formats that describe this title.",
      ids: true,
      fields: [],
    },
  ],
  People: [
    {
      key: "credits",
      title: "Credits",
      description:
        "Find people in the catalogue or this title’s original import. Set featured order for people who should appear in the featured section.",
      add: "Add contributor",
      fields: [
        entity("personId", "Person", "person", "personName"),
        choices("type", "Credit type", "CAST CREW CREATOR"),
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
        choices(
          "role",
          "Role",
          "PRODUCTION_COMPANY STUDIO NETWORK DEVELOPER PUBLISHER",
        ),
      ],
    },
  ],
  Relationships: [
    {
      key: "franchises",
      title: "Franchises and collections",
      description:
        "Search TownHawll for an existing group. If there’s no match, add a franchise, series, or shared universe manually.",
      add: "Add franchise",
      fields: [entity("id", "Franchise", "franchise", "name")],
    },
    {
      key: "relations",
      title: "Related catalogue titles",
      description:
        "Describe how this title relates to the one you select. For example, choose Sequel if this title is the sequel.",
      add: "Add relationship",
      fields: [
        entity("targetTitleId", "Target title", "title", "targetTitleName"),
        choices(
          "type",
          "Relationship from this title",
          "RELATED SEQUEL PREQUEL SPIN_OFF REBOOT ADAPTATION DLC EXPANSION STANDALONE_EXPANSION EDITION REMAKE REMASTER",
        ),
      ],
    },
  ],
  Releases: [
    {
      key: "movie",
      title: "Movie release details",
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
      title: "Series broadcast details",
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
      title: "Game release details",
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
      description:
        "Enter minimum and recommended specifications separately for each supported operating system.",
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
      description:
        "Availability is regional. Add a separate entry for each provider, market and access option.",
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
  [gameContentTab]: [],
  Media: [
    {
      key: "videos",
      title: "Videos",
      description:
        "Select Include on title to show a video. Choose one included video as the primary video.",
      add: "Add video",
      fields: [
        list("platform", "Platform", "YouTube Vimeo", true),
        {
          key: "externalKey",
          label: "Video ID",
          required: true,
          help: "Enter the video identifier from YouTube or Vimeo.",
        },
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
  if (section.key === "franchises")
    return {
      franchises: state
        .filter(({ values }) => !values.manualFranchise)
        .map(({ values }) => values.id),
      manualFranchises: state
        .filter(({ values }) => values.manualFranchise)
        .map(({ values }) => ({ name: values.name, type: values.type })),
    };
  if (section.ids) return state.map((row) => row.values.id);
  return state.map(({ values }) => ({
    ...(values.id && { id: values.id }),
    ...serializeFields(section.fields, values),
  }));
}

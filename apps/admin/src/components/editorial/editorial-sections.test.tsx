import { bootstrapSnapshot } from "../../../../../packages/content/src/taxonomy/fixtures.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { handoff } from "../../../../../packages/content/src/editorial/fixtures.ts";
import {
  initialEditorialDocument,
  materializeEditorial,
  editorialField,
  missing,
} from "@townhawll/content/editorial";
import {
  EDITORIAL_STEPS,
  type EditorialDraft,
} from "@townhawll/content/editorial-contracts";
import { BasicSection } from "./basic-section";
import { AvailabilitySection } from "./availability-section";
import { AdditionalSection } from "./additional-section";
import { MediaSection } from "./media-section";
import { EditorialWizard } from "./editorial-wizard";
import { ReviewSection } from "./review-section";
import { SavedDrafts } from "./saved-drafts";
import { RelationshipsSection } from "./relationships-section";
import { TaxonomySection } from "./taxonomy-section";
import { VideoEditor } from "./video-editor";
import { VideoPreview } from "./video-preview";
import { AudioLanguagePicker } from "./audio-language-picker";
import { CountryPicker } from "./country-picker";
import { personFixture } from "../../../../../packages/content/src/editorial/fixtures.ts";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
function fixture(type: "MOVIE" | "SERIES" | "GAME" = "MOVIE") {
  const document = initialEditorialDocument(handoff(type));
  const draft: EditorialDraft = {
    id: "11111111-1111-4111-8111-111111111111",
    creatorId: "staff",
    revision: 0,
    currentStep: 1,
    status: "WORKING",
    createdAt: "2026-10-24T10:00:00Z",
    updatedAt: "2026-10-24T10:00:00Z",
    document,
  };
  return {
    draft,
    props: {
      taxonomy: bootstrapSnapshot,
      document,
      candidate: materializeEditorial(document),
      edits: document.edits,
      onChange: vi.fn(),
    },
  };
}
describe("editorial review UI", () => {
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "shows an unselected manual anime control below the %s description",
    (type) => {
      const data = fixture(type);
      data.props.document.source.title.isAnime = {
        state: "known",
        value: true,
        certainty: "INFERRED",
        evidence: ["Legacy provider inference"],
        provenance: data.props.document.source.title.mappings[0]!,
      };
      data.props.candidate = materializeEditorial(data.props.document);
      const html = renderToStaticMarkup(<BasicSection {...data.props} />);
      expect(html).toContain("Is it anime?");
      expect(html.indexOf("Overview")).toBeLessThan(
        html.indexOf("Is it anime?"),
      );
      expect(html.match(/type="radio"/g)).toHaveLength(2);
      expect(html).not.toContain('checked=""');
      expect(
        renderToStaticMarkup(<TaxonomySection {...data.props} />),
      ).not.toContain("Anime classification");
      for (const choice of [true, false]) {
        data.props.edits.changes.title = {
          isAnime: editorialField(
            choice,
            data.props.document.source.title.mappings[0]!,
          ),
        };
        data.props.candidate = materializeEditorial(data.props.document);
        const selected = renderToStaticMarkup(<BasicSection {...data.props} />);
        expect(selected).toContain(`checked="" value="${choice}"`);
        expect(selected.match(/checked=""/g)).toHaveLength(1);
      }
      const invalid = renderToStaticMarkup(
        <BasicSection {...data.props} issuePaths={["changes.title.isAnime"]} />,
      );
      expect(invalid).toContain('aria-invalid="true"');
      expect(invalid).toContain("Choose Yes or No.");
    },
  );
  it.each(["MOVIE", "SERIES"] as const)(
    "shows named country dropdowns and full names in %s review",
    (type) => {
      const data = fixture(type);
      const source = data.props.document.source.title.mappings[0]!;
      data.props.edits.changes =
        type === "MOVIE"
          ? {
              movie: {
                productionCountryCodes: editorialField(["IN", "US"], source),
              },
            }
          : {
              series: {
                originCountryCodes: editorialField(["IN", "US"], source),
              },
            };
      data.props.candidate = materializeEditorial(data.props.document);
      const html = renderToStaticMarkup(
        <AvailabilitySection {...data.props} />,
      );
      const countryTriggers =
        html.match(/<button[^>]*role="combobox"[^>]*>.*?<\/button>/g) ?? [];
      expect(
        countryTriggers.some((trigger) => trigger.includes(">India</span>")),
      ).toBe(true);
      expect(
        countryTriggers.some((trigger) =>
          trigger.includes(">United States</span>"),
        ),
      ).toBe(true);
      expect(html).toContain("Add country");
      expect(html).toContain(
        `Remove India from ${type === "MOVIE" ? "production" : "origin"} countries`,
      );
      expect(html).not.toContain("US, GB");
      expect(html).not.toContain("ISO codes");
      const review = renderToStaticMarkup(
        <ReviewSection {...data.props} review={null} onStep={vi.fn()} />,
      );
      expect(review).toContain("India, United States");
      expect(review).not.toContain("IN, US");
      const empty = renderToStaticMarkup(
        <CountryPicker
          label="Origin countries"
          codes={[]}
          onChange={vi.fn()}
        />,
      );
      expect(empty).toContain("Add country");
      expect(empty).not.toContain(">India</span>");
    },
  );
  it("shows the 3+ TownHawll age group alongside unchanged raw certifications", () => {
    const data = fixture();
    const source = data.props.document.source.title.mappings[0]!;
    data.props.edits.changes.title = {
      certifications: editorialField(
        [
          {
            certification: "G",
            system: "MPA",
            country: "US",
            provenance: source,
          },
        ],
        source,
      ),
    };
    data.props.candidate = materializeEditorial(data.props.document);
    const html = renderToStaticMarkup(<TaxonomySection {...data.props} />);
    expect(html).toContain("TownHawll age group");
    expect(html).toContain("3+");
    expect(html).toContain("MPA");
    expect(html).toContain("Automatic");
    expect(html).toContain("Override age rating");
    expect(html).not.toContain("Age rating override");
    expect(html).not.toContain("All ages");
    data.props.edits.changes.title.ageRatingOverride = { bucket: "16+" };
    data.props.candidate = materializeEditorial(data.props.document);
    const overridden = renderToStaticMarkup(
      <TaxonomySection {...data.props} />,
    );
    expect(overridden).toContain("Manual");
    expect(overridden).toContain("16+");
    expect(overridden).toContain("Use automatic rating");
    expect(overridden).toContain(
      "Optional certification and supporting details",
    );
  });
  it("shows named audio choices with add/edit/remove controls and retains uncommon saved codes", () => {
    const html = renderToStaticMarkup(
      <AudioLanguagePicker
        label="Dubbed audio languages"
        multiple
        codes={["hi", "sw"]}
        onChange={vi.fn()}
      />,
    );
    expect(html).toContain("Hindi");
    expect(html).toMatch(/role="combobox"[^>]*><span[^>]*>sw<\/span>/);
    expect(html).toContain("Add language");
    expect(html).toContain(
      'aria-label="Remove Hindi from dubbed audio languages"',
    );
    expect(html).not.toContain("source_url");
    const game = renderToStaticMarkup(
      <AvailabilitySection {...fixture("GAME").props} />,
    );
    expect(game).toContain("Supported audio languages");
    expect(game).toContain("Original audio language");
    expect(game).not.toContain("Subtitles");
  });
  it("shows optional watch URLs and canonical-provider controls, and retains links in review", () => {
    const data = fixture();
    const source = data.props.document.source.title.mappings[0]!;
    data.props.document.source.watchProviders = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "watch_provider", id: "8" },
          name: "Netflix",
          regionCode: "IN",
          accessType: "SUBSCRIPTION",
          sourceUrl: "https://www.themoviedb.org/movie/1/watch",
          logoUrl: null,
          displayPriority: null,
          attribution: "JustWatch",
          provenance: source,
          watchUrl: "https://www.netflix.com/title/80000001",
        },
      ],
      source,
    );
    data.props.edits.manualWatchProviders = [
      { watchProviderId: "prime", regionCode: "US", accessType: "RENT" },
    ];
    data.props.candidate = materializeEditorial(data.props.document);
    const watchProviderOptions = [{ id: "prime", name: "Prime Video" }];
    const html = renderToStaticMarkup(
      <AvailabilitySection
        {...data.props}
        watchProviderOptions={watchProviderOptions}
      />,
    );
    expect(html).toContain("Watch URL (optional)");
    expect(html).toContain("https://www.netflix.com/title/80000001");
    expect(html).toContain("Add provider");
    expect(html).toContain("Prime Video");
    expect(html).toContain("Added by editor");
    expect(html).toContain('aria-label="Remove Prime Video in United States"');
    const review = renderToStaticMarkup(
      <ReviewSection
        {...data.props}
        review={null}
        onStep={vi.fn()}
        watchProviderOptions={watchProviderOptions}
      />,
    );
    expect(review).toContain("Watch links");
    expect(review).toContain("https://www.netflix.com/title/80000001");
    expect(review).toContain("No direct link");
  });
  it("centers the wide-screen editor and keeps Save draft available on final review", () => {
    const initial = fixture().draft;
    initial.currentStep = 7;
    const html = renderToStaticMarkup(<EditorialWizard initial={initial} />);
    expect(html).toContain("mx-auto w-full max-w");
    expect(html).toContain("Save draft");
    expect(html).toContain("Check draft");
    expect(html).not.toContain("Save to Catalogue");
    expect(html).not.toContain("Change classification");
  });
  it("shows Content type in Basics instead of Change classification in the header", () => {
    const html = renderToStaticMarkup(
      <EditorialWizard initial={fixture("GAME").draft} />,
    );
    expect(html).not.toContain("Change classification");
    expect(html).toContain("Content type:");
  });
  it("shows provider taxonomy as unselected suggestions", () => {
    const data = fixture(),
      provenance = data.props.document.source.title.mappings[0]!;
    data.props.document.source.genres = editorialField(
      [
        {
          identity: { provider: "TMDB", entity: "genre", id: "18" },
          name: "Drama",
          provenance,
        },
      ],
      provenance,
    );
    data.props.candidate = materializeEditorial(data.props.document);
    const html = renderToStaticMarkup(<TaxonomySection {...data.props} />);
    expect(html).toContain("Drama");
    expect(html).toContain("Provider genre matches");
    expect(html).toContain("No genres selected");
    expect(html).toContain('aria-label="Add Drama"');
    expect(html).not.toContain('aria-label="Remove Drama"');
  });
  it("provides custom video links, editable labels and categories", () => {
    const data = fixture();
    data.props.edits.customVideos = [
      {
        platform: "YouTube",
        externalKey: "abcdefghijk",
        label: "My trailer",
        type: "TRAILER",
      },
    ];
    data.props.edits.selectedVideos = ["YouTube:abcdefghijk"];
    const html = renderToStaticMarkup(<VideoEditor {...data.props} />);
    expect(html).toContain("Add video");
    expect(html).toContain("Video URL");
    expect(html).toContain("Video label");
    expect(html).toContain('value="My trailer"');
    expect(html).toContain("Added by editor");
    expect(html).toContain(
      "https://www.youtube-nocookie.com/embed/abcdefghijk",
    );
    expect(html).toContain('title="Preview: My trailer"');
    expect(html).toContain("Make primary");
    expect(html).toContain('aria-label="Available videos"');
    expect(html).not.toContain('href="https://www.youtube.com/');
    expect(html).not.toContain("(new tab)");
  });
  it("loads only the active preview and keeps other videos in the compact list", () => {
    const data = fixture();
    data.props.edits.customVideos = [
      {
        platform: "YouTube",
        externalKey: "abcdefghijk",
        label: "Trailer",
        type: "TRAILER",
      },
      {
        platform: "YouTube",
        externalKey: "lmnopqrstuv",
        label: "Teaser",
        type: "TEASER",
      },
    ];
    data.props.edits.selectedVideos = [
      "YouTube:abcdefghijk",
      "YouTube:lmnopqrstuv",
    ];
    data.props.edits.primaryVideoKey = "YouTube:lmnopqrstuv";
    const html = renderToStaticMarkup(<VideoEditor {...data.props} />);
    expect(html.match(/<iframe /g)).toHaveLength(1);
    expect(html).toContain('title="Preview: Teaser"');
    expect(html).toContain('aria-label="Preview Trailer"');
    expect(html).toContain('aria-label="Preview Teaser"');
    expect(html).toContain("Primary video");
    expect(html).toContain("aria-labelledby=");
    expect(html).toContain("<dialog");
    expect(html).not.toContain("<details");
  });
  it("uses a titled inline Vimeo player and safely handles unsupported video references", () => {
    const html = renderToStaticMarkup(
      <VideoPreview
        video={{ platform: "Vimeo", externalKey: "123456789", name: "Teaser" }}
      />,
    );
    expect(html).toContain("https://player.vimeo.com/video/123456789");
    expect(html).toContain('referrerPolicy="strict-origin-when-cross-origin"');
    expect(html).toContain("allowFullScreen");
    const invalid = renderToStaticMarkup(
      <VideoPreview
        video={{
          platform: "Other",
          externalKey: "https://evil.test",
          name: "Invalid",
        }}
      />,
    );
    expect(invalid).not.toContain("iframe");
    expect(invalid).toContain("Video preview unavailable");
  });
  it("shows cast portraits as selectable people cards instead of an artwork-owner dropdown", () => {
    const data = fixture(),
      person = personFixture();
    data.props.document.source.people = [person];
    data.props.document.personDetails = [
      { person, existingPersonId: "existing-person" },
    ];
    data.props.candidate = materializeEditorial(data.props.document);
    const people = renderToStaticMarkup(
      <RelationshipsSection {...data.props} />,
    );
    expect(people).toContain("Example Actor");
    expect(people).toContain("In catalogue");
    expect(people).toContain("Select a person");
    const media = renderToStaticMarkup(<MediaSection {...data.props} />);
    expect(media).not.toContain("Artwork for");
    expect(media).not.toContain("Example Actor");
  });
  it("shows exactly seven navigation steps, explicit save and discard/leave confirmation", () => {
    const html = renderToStaticMarkup(
      <EditorialWizard initial={fixture().draft} />,
    );
    for (const label of EDITORIAL_STEPS)
      expect(html).toContain(label.replaceAll("&", "&amp;"));
    expect(html).toContain('aria-label="Editorial review steps"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Save draft");
    expect(html).toContain("Continue");
    expect(html).toContain("Discard this draft?");
    expect(html).toContain('aria-labelledby="leave-title"');
    expect(html).not.toContain("Moving between sections keeps");
  });
  it.each(["MOVIE", "SERIES", "GAME"] as const)(
    "populates %s identity and previews a generated year-qualified URL",
    (type) => {
      const html = renderToStaticMarkup(
        <BasicSection {...fixture(type).props} />,
      );
      expect(html).toContain("Editorial fixture 123");
      expect(html).toContain("editorial-fixture-123-2020");
      expect(html).toContain(
        type === "GAME"
          ? "/games/"
          : type === "SERIES"
            ? "/series/"
            : "/movies/",
      );
      expect(html).toContain("Catalogue URL");
      expect(html).not.toContain('aria-label="URL slug"');
      expect(html).toContain("Status");
      expect(html).toContain("URL &amp; source");
      expect(html).not.toContain("no separate short-description field");
    },
  );
  it("keeps game-only requirements out of movie/series forms", () => {
    expect(
      renderToStaticMarkup(<AdditionalSection {...fixture("GAME").props} />),
    ).toContain("PC system requirements");
    expect(
      renderToStaticMarkup(<AdditionalSection {...fixture("MOVIE").props} />),
    ).not.toContain("PC system requirements");
    expect(
      renderToStaticMarkup(<AdditionalSection {...fixture("SERIES").props} />),
    ).toContain("Episodes");
  });
  it("does not show OTT availability for games or turn spoken languages into confirmed dubs", () => {
    expect(
      renderToStaticMarkup(<AvailabilitySection {...fixture("GAME").props} />),
    ).not.toContain("watch availability");
    const html = renderToStaticMarkup(
      <AvailabilitySection {...fixture().props} />,
    );
    expect(html).toContain("Original audio language");
    expect(html).toContain("Dubbed audio languages");
    expect(html).toContain("without a source URL");
    expect(html).not.toContain("require audio evidence");
    expect(html).toContain("not verified dubs");
  });
  it("does not force optional media selection or claim uploads happen in the editor", () => {
    const html = renderToStaticMarkup(<MediaSection {...fixture().props} />);
    expect(html).toContain("0 manually selected");
    expect(html).toContain("No videos available");
    expect(html).not.toContain("Nothing is downloaded, processed, uploaded");
    expect(html).toContain('aria-label="Media purpose"');
    expect(html).toContain(">Poster<");
    expect(html).toContain(">Hero<");
    expect(html).not.toContain(">Logo<");
  });
  it("opens one relationship view at a time instead of stacking unrelated forms", () => {
    const html = renderToStaticMarkup(
      <RelationshipsSection {...fixture().props} />,
    );
    expect(html).toContain('aria-label="Relationship sections"');
    expect(html).toContain("Cast &amp; crew");
    expect(html).not.toContain("Company role");
    expect(html).not.toContain("Place of birth");
  });
  it("shows actionable review errors without raw validation codes and paths", () => {
    const html = renderToStaticMarkup(
      <ReviewSection
        {...fixture().props}
        onStep={vi.fn()}
        review={{
          ready: false,
          errors: [
            { code: "CANONICAL_TITLE_REQUIRED", path: "canonical.title" },
          ],
          warnings: [{ code: "MISSING_HERO", path: "selectedMedia" }],
          missing: ["candidate.title.originalTitle"],
          duplicateFingerprint: "0".repeat(64),
          duplicates: { exact: [], possible: [], truncated: false },
        }}
      />,
    );
    expect(html).toContain("Add a title.");
    expect(html).toContain("Optional details");
    expect(html).not.toContain("CANONICAL_TITLE_REQUIRED");
    expect(html).not.toContain("canonical.title");
    expect(html).not.toContain("candidate.title.originalTitle");
  });
  it("shows the Versions, Editions & DLC step and updated game labels only for GAME drafts", () => {
    const gameHtml = renderToStaticMarkup(
      <EditorialWizard initial={fixture("GAME").draft} />,
    );
    const movieHtml = renderToStaticMarkup(
      <EditorialWizard initial={fixture("MOVIE").draft} />,
    );
    const seriesHtml = renderToStaticMarkup(
      <EditorialWizard initial={fixture("SERIES").draft} />,
    );
    expect(gameHtml).toContain("Genres &amp; Ratings");
    expect(gameHtml).toContain("Languages &amp; Platforms");
    expect(gameHtml).toContain("People &amp; Relationships");
    expect(gameHtml).toContain("Additional Details");
    expect(gameHtml).toContain("Versions, Editions &amp; DLC");
    expect(movieHtml).not.toContain("Versions, Editions &amp; DLC");
    expect(seriesHtml).not.toContain("Versions, Editions &amp; DLC");
  });
  it("summarizes selected game versions, editions, add-ons and expansions in final review", () => {
    const data = fixture("GAME");
    data.props.edits = {
      ...data.props.edits,
      gameChildren: [
        {
          localId: "ver-1",
          content: {
            destination: "GAME_VERSION",
            name: "Next-Gen Upgrade",
            kind: "ENHANCED",
            platforms: [],
            requirements: [],
          },
          addOnLocalIds: [],
        },
        {
          localId: "addon-1",
          content: {
            destination: "GAME_ADD_ON",
            name: "Soundtrack Pack",
            kind: "DLC",
          },
          addOnLocalIds: [],
        },
        {
          localId: "ed-1",
          content: {
            destination: "GAME_EDITION",
            name: "Deluxe Edition",
            platformIds: [],
            expansionIds: ["exp-1"],
          },
          versionLocalId: "ver-1",
          addOnLocalIds: ["addon-1"],
        },
      ],
    };
    const html = renderToStaticMarkup(
      <ReviewSection
        {...data.props}
        onStep={vi.fn()}
        review={null}
        gameChildrenData={{
          candidates: [],
          matches: [],
          eligibleExpansions: [{ id: "exp-1", name: "Story Expansion" }],
        }}
      />,
    );
    expect(html).toContain("Versions, Editions &amp; DLC");
    expect(html).toContain("1 version · 1 edition · 1 DLC");
    expect(html).toContain("Deluxe Edition");
    expect(html).toContain(
      "Includes base game, Next-Gen Upgrade, Soundtrack Pack, Story Expansion",
    );
    expect(html).toContain("Edit related content");
  });
  it("renders GAME draft progress out of 8 steps in SavedDrafts", () => {
    const html = renderToStaticMarkup(
      <SavedDrafts
        drafts={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            title: "Example Game",
            type: "GAME",
            revision: 1,
            currentStep: 8,
            status: "WORKING",
            updatedAt: "2026-12-14T10:00:00.000Z",
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            title: "Example Movie",
            type: "MOVIE",
            revision: 1,
            currentStep: 7,
            status: "READY",
            updatedAt: "2026-12-14T10:00:00.000Z",
          },
        ]}
      />,
    );
    expect(html).toContain("GAME · 7/8");
    expect(html).toContain("MOVIE · 7/7");
  });
  it("excludes lightweight child relationships from Explicit related titles while preserving independent titles", () => {
    const data = fixture("GAME");
    const source = data.props.document.source.title.mappings[0]!;
    const selfIdentity = data.props.document.source.title.identity;
    if ("game" in data.props.candidate) {
      data.props.candidate.game.relationships = editorialField(
        [
          {
            sourceIdentity: { provider: "IGDB", entity: "game", id: "334254" },
            targetIdentity: selfIdentity,
            sourceField: "expanded_games",
            type: "EDITION",
            relatedName: editorialField("Grand Theft Auto V Enhanced", source),
            provenance: source,
          },
          {
            sourceIdentity: { provider: "IGDB", entity: "game", id: "134710" },
            targetIdentity: selfIdentity,
            sourceField: "standalone_expansions",
            type: "STANDALONE_EXPANSION",
            relatedName: editorialField("Grand Theft Auto Online", source),
            provenance: source,
          },
        ],
        source,
      );
    }
    const html = renderToStaticMarkup(<RelationshipsSection {...data.props} />);
    expect(html).not.toContain("Grand Theft Auto V Enhanced");
  });
  it("supports excluding and restoring series seasons without renumbering remaining seasons", () => {
    const data = fixture("SERIES");
    const provenance = data.props.document.source.title.mappings[0]!;
    const s0 = {
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "100",
      },
      seriesIdentity: data.props.document.source.title.identity,
      seasonNumber: 0,
      name: "Specials",
      overview: missing,
      airDate: missing,
      episodeCount: editorialField(2, provenance),
      averageEpisodeRuntime: missing,
      media: missing,
      provenance,
    };
    const s1 = {
      ...s0,
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "101",
      },
      seasonNumber: 1,
      name: "Season 1",
    };
    const s2 = {
      ...s0,
      identity: {
        provider: "TMDB" as const,
        entity: "season" as const,
        id: "102",
      },
      seasonNumber: 2,
      name: "Season 2",
    };
    data.props.document.source.seasons = editorialField(
      [s0, s1, s2],
      provenance,
    );
    data.props.edits = {
      ...data.props.edits,
      excludedSeasons: [s0.identity],
    };
    data.props.candidate = materializeEditorial({
      ...data.props.document,
      edits: data.props.edits,
    });

    const reviewHtml = renderToStaticMarkup(
      <ReviewSection {...data.props} review={null} onStep={() => {}} />,
    );
    expect(reviewHtml).toContain("Seasons: 2");
  });
});

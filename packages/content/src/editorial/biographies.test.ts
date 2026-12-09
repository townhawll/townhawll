import { describe, expect, it } from "vitest";
import type { PersonCandidate } from "@townhawll/integrations/catalogue-candidates";
import { prepareBiography } from "./biographies.ts";
import { createTmdbAdapter } from "@townhawll/integrations/tmdb";
import {
  BIOGRAPHY_RULES_VERSION,
  biographyResultSchema,
} from "./biography-contracts.ts";
import { personFixture } from "./fixtures.ts";
import { contributorHandoff } from "./contributors.fixtures.ts";
import {
  editorialField,
  initialEditorialDocument,
  withEditorialPerson,
  materializeEditorial,
  acceptedPersonBiography,
  validateEditorialEdits,
  editPersonBiography,
  currentEditorialEdits,
  biographyInputField,
  biographyIsAccepted,
  biographyNeedsPreparation,
  featuredBiographyIssues,
} from "./document.ts";
import regressions from "./fixtures/biography-regressions.json" with { type: "json" };

function profile(text: string, name = "Example Actor"): PersonCandidate {
  const p = personFixture();
  return {
    ...p,
    name,
    biography: editorialField(text, p.provenance),
    detailStatus: "AVAILABLE",
  };
}
function credit(
  p: PersonCandidate,
  title = "Earlier Work",
  releaseDate: string | null = "2010-01-01",
) {
  return {
    personIdentity: p.identity,
    titleIdentity: { provider: "TMDB", entity: "movie", id: "12" } as const,
    title,
    type: "CAST" as const,
    characterName: "Lead",
    job: null,
    releaseDate,
    provenance: p.provenance,
  };
}
describe("deterministic professional biographies", () => {
  it("retains training and named work while removing orphaned transitions and plot prose", () => {
    const p = profile(
      "Rutger Hauer was a Dutch film actor. Returning home, he worked as an electrician and a carpenter for three years while attending acting classes at night school. He went on to join an experimental troupe, with which he remained for five years before he was cast in the lead role in the very successful 1969 television series Floris. Set in South Africa and starring Michael Caine and Sidney Poitier, the film was an action melodrama with a focus on apartheid.",
      "Rutger Hauer",
    );
    expect(prepareBiography(p).text).toBe(
      "Rutger Hauer was a Dutch film actor. He attended acting classes at night school. He went on to join an experimental troupe, with which he remained for five years before he was cast in the lead role in the 1969 television series Floris.",
    );
  });
  it("keeps a comedian's own stage personas and professional work ahead of critical comparisons", () => {
    const p = profile(
      "Barry Humphries was an Australian comedian and character actor, perhaps best known for his on-stage and television alter egos Dame Edna Everage, a Melbourne housewife, and Sir Les Patterson, Australia's cultural attaché. He was a film producer and script writer, a star of London's West End musical theatre, an award-winning writer. A biographer described Humphries as the most significant comedian to emerge since Charlie Chaplin.",
      "Barry Humphries",
    );
    expect(prepareBiography(p).text).toBe(
      "Barry Humphries was an Australian comedian and character actor, known for the alter egos Dame Edna Everage and Sir Les Patterson. He was a film producer and script writer and worked in London's West End musical theatre.",
    );
  });
  it("retains a broadcaster's defining source work instead of inferring a profession from cast labels", () => {
    const p = profile(
      'Sir David Attenborough (born May 8, 1926) is a broadcaster and naturalist. His career as the respected face and voice of natural history programmes has endured for more than 50 years. He is best known for writing and presenting the nine "Life" series, in conjunction with the BBC Natural History Unit. He is the younger brother of director, producer and actor Richard Attenborough.',
      "David Attenborough",
    );
    p.careerCredits = editorialField([credit(p, "NOVA")], p.provenance);
    const result = prepareBiography(p);
    expect(result.method).toBe("DETERMINISTIC_EXTRACT");
    expect(result.text).toContain(
      "David Attenborough is a broadcaster and naturalist.",
    );
    expect(result.text).toContain(
      'writing and presenting the nine "Life" series',
    );
    expect(result.text).not.toMatch(/Richard|NOVA|is an actor/);
  });
  it("drops a follow-up about 'the movie' after a list of credited works", () => {
    const p = profile(
      "Example Actor is an actor. He portrayed a pilot in First Film and an officer in Second Film. The movie won over audiences abroad. Actor's supporting role, however, was barely noticed in Hollywood. He later studied acting at night school.",
    );
    p.careerCredits = editorialField(
      [
        credit(p, "First Film"),
        {
          ...credit(p, "Second Film"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "13" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toContain("First Film");
    expect(result.text).toContain("Second Film");
    expect(result.text).toContain("studied acting at night school");
    expect(result.text).not.toContain("The movie");
    expect(result.text).not.toContain("Hollywood");
  });
  it("resolves a dated film without adding its series adaptation or a nested title", () => {
    const p = profile(
      "Example Actor is an actor. He played a detective in Northern Lights (2010).",
    );
    p.careerCredits = editorialField(
      [
        credit(p, "Northern Lights"),
        {
          ...credit(p, "Northern Lights", "2020-01-01"),
          titleIdentity: { provider: "TMDB", entity: "series", id: "13" },
        },
        {
          ...credit(p, "Lights"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "14" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toContain("Northern Lights");
    expect(
      result.evidence
        .filter((row) => row.kind === "CAREER_CREDIT")
        .map((row) => row.titleIdentity?.id),
    ).toEqual(["12"]);
  });
  it("withholds an ambiguous undated mention and records why", () => {
    const p = profile(
      "Example Actor is an actor. He played a detective in First Work.",
    );
    p.careerCredits = editorialField(
      [
        credit(p, "First Work"),
        {
          ...credit(p, "First Work", "2020-01-01"),
          titleIdentity: { provider: "TMDB", entity: "series", id: "13" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toBe("Example Actor is an actor.");
    expect(result.warnings.join(" ")).toContain("single production");
    expect(result.quality).toBe("NEEDS_REVIEW");
  });
  it("drops a period-dependent sentence when the source antecedent was omitted", () => {
    const p = profile(
      "Example Actor is a producer. She produced her first film in 1992. She married in 2018. Her film work during this period included Another Film (2019).",
    );
    expect(prepareBiography(p).text).toBe(
      "Example Actor is a producer. She produced her first film in 1992.",
    );
  });
  it("never reinterprets a theatre performance as an identically titled screen credit", () => {
    const p = profile(
      "Example Actor is an actor. He won a Tony for his Broadway performance in First Film.",
    );
    p.careerCredits = editorialField([credit(p, "First Film")], p.provenance);
    expect(prepareBiography(p).text).toBe("Example Actor is an actor.");
  });
  it("omits series premiere dates from generated references", () => {
    const p = profile(
      "Example Actor is an actor. He played a detective in First Show.",
    );
    p.careerCredits = editorialField(
      [
        {
          ...credit(p, "First Show"),
          titleIdentity: { provider: "TMDB", entity: "series", id: "13" },
        },
      ],
      p.provenance,
    );
    expect(prepareBiography(p).text).toContain("First Show");
    expect(prepareBiography(p).text).not.toContain("2010");
  });
  it("keeps a verified professional-name introduction, producing credits and punctuation inside titles", () => {
    const p = profile(
      "Other Name, a British actress, is professionally known as Example Actor. She starred in First vs. Second and produced Third Film.",
    );
    expect(prepareBiography(p).text).toBe(
      "Example Actor is a British actress. She starred in First vs. Second and produced Third Film.",
    );
  });
  it("keeps the professional partnership inside a personal and commercial aside", () => {
    const p = profile(
      "Example Actor is a producer. She produced films directed by her husband, Robin Green, which have grossed billions worldwide.",
    );
    expect(prepareBiography(p).text).toBe(
      "Example Actor is a producer. She produced films directed by Robin Green.",
    );
  });
  it("keeps soundtrack-only contributions out of composer examples", () => {
    const p = personFixture();
    p.careerCredits = editorialField(
      [
        {
          ...credit(p, "First Film"),
          type: "CREW",
          job: "Original Music Composer",
        },
        {
          ...credit(p, "Second Film"),
          type: "CREW",
          job: "Additional Soundtrack",
          titleIdentity: { provider: "TMDB", entity: "movie", id: "13" },
        },
      ],
      p.provenance,
    );
    expect(prepareBiography(p).text).toContain("First Film");
    expect(prepareBiography(p).text).not.toContain("Second Film");
  });
  it("separates completeness from quality and flags current affiliations", () => {
    const strong = prepareBiography(
      profile(
        "Example Actor is a filmmaker. She directed two independent films.",
      ),
    );
    expect(strong).toMatchObject({
      quality: "GOOD",
      completeness: "SHORT_INTRODUCTION",
    });
    expect(
      prepareBiography(
        profile(
          "Example Actor is a filmmaker. She is the head of Maple Films.",
        ),
      ).quality,
    ).toBe("NEEDS_REVIEW");
  });
  it("keeps an attested professional alias and career prose in source order", () => {
    const p = profile(
      "Riya Sharma is a filmmaker. She served as a judge on a television series. Her work includes titles such as Where Next? (2008) and Home (2010).",
      "Riya Verma",
    );
    p.aliases = ["Riya Sharma"];
    p.careerCredits = editorialField(
      [credit(p, "Unrelated Film")],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toBe(
      "Riya Verma is a filmmaker. She served as a judge on a television series. Her work includes titles such as Where Next? (2008) and Home (2010).",
    );
    expect(
      result.evidence.filter((row) => row.kind === "PROVIDER_BIOGRAPHY"),
    ).toHaveLength(3);
    p.aliases = [];
    expect(prepareBiography(p).text).not.toContain("judge");
  });

  it("labels a one-sentence source supplemented with verified credits as short", () => {
    const p = profile("Example Actor is an actor.");
    p.careerCredits = editorialField(
      [
        credit(p, "One Film"),
        {
          ...credit(p, "Another Film"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "22" },
        },
      ],
      p.provenance,
    );
    expect(prepareBiography(p)).toMatchObject({
      quality: "SHORT",
      completeness: "SHORT_INTRODUCTION",
    });
  });

  it("groups title-focused references instead of repeating a template for each character sentence", () => {
    const person = profile(
      "Example Actor is an actor. He played a detective in First Film. He portrayed a teacher in Second Film. He played a king in First Film.",
    );
    person.careerCredits = editorialField(
      [
        credit(person, "First Film"),
        {
          ...credit(person, "Second Film"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "13" },
        },
      ],
      person.provenance,
    );
    const result = prepareBiography(person);
    expect(result.text).toBe(
      "Example Actor is an actor. His film work includes “First Film” (2010) and “Second Film” (2010).",
    );
    expect(
      result.evidence.filter((row) => row.kind === "CAREER_CREDIT"),
    ).toHaveLength(2);
  });
  it("keeps short fallbacks retryable when career details are missing, without regenerating reviewed decisions", () => {
    const document = initialEditorialDocument(contributorHandoff());
    const person = document.source.people[0]!;
    document.biographies = [
      {
        ...prepareBiography(profile("Person 1 is an actor.", person.name)),
        identity: person.identity,
        id: "00000000-0000-4000-8000-000000000001",
      },
    ];
    expect(biographyNeedsPreparation(document, person.identity)).toBe(true);
    document.personDetails = [
      {
        person: {
          ...person,
          careerCredits: editorialField([], person.provenance),
        },
        existingPersonId: null,
      },
    ];
    expect(biographyNeedsPreparation(document, person.identity)).toBe(false);
    document.personDetails = [];
    document.biographyReviews = [
      {
        identity: person.identity,
        proposalId: document.biographies[0]!.id,
        method: "MANUAL",
        decision: "ACCEPTED",
        text: "My reviewed biography.",
      },
    ];
    expect(biographyNeedsPreparation(document, person.identity)).toBe(false);
  });
  it("keeps a substantial career paragraph through the real appended-response shape instead of reducing it to one line", async () => {
    // Public source paragraph observed in the TMDB smoke test; IDs and calendar days are synthetic.
    const biography =
      "Ranbir Raj Kapoor (born 28 September 1982) is an Indian actor who works in Hindi-language films. He is one of the most prominent male actors working today in Bollywood. The son of actors Rishi Kapoor and Neetu Singh, and the grandson of actor-director Raj Kapoor, Kapoor pursued filmmaking and method acting at the School of Visual Arts and the Lee Strasberg Theatre and Film Institute, respectively. Over the years, Kapoor has built a reputation for choosing diverse roles. He has played everything from a troubled musician in “Rockstar” (2011) to a historical figure in “Besharam” (2013) and a gangster in “Barfi!” (2012), earning praise for his emotional depth and naturalistic style. His performances have won him multiple Filmfare Awards, India’s most prestigious film honours.";
    const adapter = createTmdbAdapter(
      {
        accessToken: "fixture-token",
        http: { maxAttempts: 1, requestsPerSecond: 100 },
      },
      {
        fetch: () =>
          Promise.resolve(
            Response.json({
              id: 85034,
              name: "Ranbir Kapoor",
              biography,
              combined_credits: {
                cast: ["Rockstar", "Besharam", "Barfi!"].map(
                  (title, index) => ({
                    id: index + 1,
                    title,
                    media_type: "movie",
                    release_date: ["2011-01-01", "2013-01-01", "2012-01-01"][
                      index
                    ],
                    character: "Untrusted character description",
                  }),
                ),
                crew: [],
              },
            }),
          ),
      },
    );
    const person = await adapter.getPerson("85034", { careerCredits: true });
    expect(person.careerCredits).toMatchObject({ state: "known" });
    const result = prepareBiography(person);
    expect(result.text).toContain("School of Visual Arts");
    expect(result.text).toContain("Lee Strasberg Theatre and Film Institute");
    for (const title of ["Rockstar", "Besharam", "Barfi!"])
      expect(result.text).toContain(title);
    expect(result.text!.split(/\s+/).length).toBeGreaterThanOrEqual(55);
    expect(result.text).not.toMatch(
      /historical figure|gangster|troubled musician|Filmfare|Awards|Rishi Kapoor|Neetu Singh/,
    );
    expect(result.quality).toBe("GOOD");
  });
  it("removes an attached award clause without throwing away the career statement", () => {
    const result = prepareBiography(
      profile(
        "Example Actor is an actor. She appeared in the romantic drama First Film (2015), for which she received a Filmfare Award for Best Supporting Actor. She later appeared in Second Film (2018).",
      ),
    );
    expect(result.text).toContain(
      "She appeared in the romantic drama First Film (2015).",
    );
    expect(result.text).toContain("She later appeared in Second Film (2018).");
    expect(result.text).not.toMatch(/Filmfare|Award|for which/);
  });
  it.each([
    {
      name: "Ranbir Kapoor",
      source:
        "Ranbir Raj Kapoor is an Indian actor who works in Hindi-language films. He has played everything from a troubled musician in “Rockstar” (2011) to a historical figure in “Besharam” (2013) and a gangster in “Barfi!”.",
      titles: ["Rockstar", "Besharam", "Barfi!"],
      forbidden: /historical figure|gangster|troubled musician|played|as a/i,
    },
    {
      name: "Yash",
      source:
        "**Naveen Kumar Gowda**, known mononymously by his screen name **Yash**, is an Indian actor who primarily works in Kannada films. Starting out as a backstage worker, he progressed to stage acting. His major breakthrough came with *Moggina Manasu* (2008), for which he received the Filmfare Award for Best Supporting Actor. His blockbuster *K.G.F: Chapter 1* propelled him to pan-Indian stardom.",
      titles: ["Moggina Manasu", "K.G.F: Chapter 1", "K.G.F: Chapter 2"],
      forbidden: /Filmfare|award|blockbuster|stardom|portraying|\*\*/i,
    },
    {
      name: "Sai Pallavi",
      source:
        "Sai Pallavi Senthamarai Kannan is an Indian actress who predominantly works in Telugu, Tamil, and Malayalam cinema. Pallavi made her acting debut as the college lecturer Malar in Premam (2015), for which she received the Filmfare Award for Best Female Debut – South. She later appeared in Fidaa.",
      titles: ["Premam", "Fidaa"],
      forbidden: /Malar|college lecturer|Filmfare|award|debut|as the/i,
    },
    {
      name: "Example Producer",
      source:
        "Example Producer is an American producer and former studio chairperson. Her production credits include First Film. For her work she received an Academy Award. She has won many other awards and is considered one of the greatest producers.",
      titles: ["First Film", "Second Film"],
      forbidden: /Academy Award|awards|greatest|won many/i,
    },
    {
      name: "Example Actress",
      source:
        "Example Actress is an award-winning British actress known for portraying a royal figure in First Film. She won a Golden Globe and received several Oscar nominations for Second Film.",
      titles: ["First Film", "Second Film"],
      forbidden:
        /royal figure|portray|award.winning|Golden Globe|Oscar|nominat/i,
    },
    {
      name: "Example Performer",
      source:
        "Example Performer is an actor. He made his debut in First Film and rose to fame as a detective in Second Film. He was nominated for an Emmy for Third Film.",
      titles: ["First Film", "Second Film", "Third Film"],
      forbidden: /debut|rose to fame|as a|detective|Emmy|nominat/i,
    },
  ])(
    "builds title-focused prose for $name without trusting source character or award claims",
    (row) => {
      // User-reported prose plus synthetic identity-qualified credit snapshots; not factual research.
      const p = profile(row.source, row.name);
      p.careerCredits = editorialField(
        row.titles.map((title, index) => ({
          ...credit(p, title, null),
          titleIdentity: {
            provider: "TMDB" as const,
            entity: "movie" as const,
            id: String(index + 1),
          },
        })),
        p.provenance,
      );
      const result = prepareBiography(p);
      expect(result.text).toContain(`${row.name} is`);
      if (row.name === "Example Actress")
        expect(result.text).toContain("Example Actress is a British actress.");
      for (const title of row.titles.filter((title) =>
        row.source.includes(title),
      ))
        expect(result.text).toContain(title);
      expect(result.text).not.toMatch(row.forbidden);
      expect(result.evidence.some((row) => row.kind === "CAREER_CREDIT")).toBe(
        true,
      );
      expect(result.rulesVersion).toBe(BIOGRAPHY_RULES_VERSION);
      expect(biographyResultSchema.safeParse(result).success).toBe(true);
    },
  );
  it("removes lesser-award clauses and Oscar claims equally without inferring prestige or independent verification", () => {
    const p = profile(
      "Example Actor is an Indian actor, for which he received the Filmfare Award for Best Supporting Actor. He received an Oscar for First Film. His accolades include several awards and nominations.",
    );
    p.careerCredits = editorialField([credit(p, "First Film")], p.provenance);
    const result = prepareBiography(p);
    expect(result.text).toContain("Example Actor is an Indian actor.");
    expect(result.text).toContain("First Film");
    expect(result.text).not.toMatch(
      /Filmfare|Oscar|award|nomination|accolade/i,
    );
  });
  it.each([
    "winner of a national film prize",
    "recipient of three Grammys",
    "winner of several Filmfares",
    "winner of an Oscar",
  ])("omits recognition language without a prestige exception: %s", (claim) => {
    const result = prepareBiography(
      profile(`Example Actor is an actor and ${claim}.`),
    );
    expect(result.text).toBe("Example Actor is an actor.");
  });
  it("preserves meaningful words in credited titles and never emits the provider character field", () => {
    const p = personFixture();
    p.careerCredits = editorialField(
      [
        credit(p, "A Star Is Born"),
        {
          ...credit(p, "Gangster"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "14" },
          characterName: "Historical king as a gangster",
        },
        {
          ...credit(p, "Oscar"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "15" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toContain("A Star Is Born");
    expect(result.text).toContain("“Gangster”");
    expect(result.text).toContain("“Oscar”");
    expect(result.text).not.toMatch(/Historical king|as a/);
  });
  it("preserves useful complete source prose and evidence without mutation", () => {
    const text =
      "Example Actor is an actor and writer. His screen credits include several television dramas and independent films, and he has also written for the stage and performed in regional theatre productions across several cities throughout his professional career.";
    const p = profile(text),
      before = structuredClone(p),
      result = prepareBiography(p);
    expect(result.text).toBe(text);
    expect(result.method).toBe("SOURCE_PRESERVED");
    expect(result.quality).toBe("GOOD");
    expect(result.evidence[0]?.excerpt).toContain("actor and writer");
    expect(p).toEqual(before);
    expect(prepareBiography(p)).toEqual(result);
    expect(biographyResultSchema.safeParse(result).success).toBe(true);
  });
  it("omits personal trivia, promotion, duplicates, markup and unfinished claims", () => {
    const p = profile(
      "<script>alert(1)</script><p>Example Actor (born 12 May 1980) is an actor.</p><p>He starred in “First Work”. He starred in “First Work”. He married in 2010. He is the greatest actor ever. He played the role of",
    );
    p.careerCredits = editorialField(
      [credit(p, "First Work", null)],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toBe(
      "Example Actor is an actor. He starred in “First Work”.",
    );
    expect(result.method).toBe("DETERMINISTIC_EXTRACT");
    expect(result.text).not.toMatch(/born|married|greatest|alert|role of/);
  });
  it("keeps verified title punctuation while dropping character names and portrayals", () => {
    const p = profile(
      "Example Actor is an actor. He played Lt. Smith in “L.A. Heat” and Mr. X in “The X-Files”.",
    );
    p.careerCredits = editorialField(
      [
        credit(p, "L.A. Heat"),
        {
          ...credit(p, "The X-Files"),
          titleIdentity: { provider: "TMDB", entity: "series", id: "13" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.text).toContain("L.A. Heat");
    expect(result.text).toContain("The X-Files");
    expect(result.text).not.toMatch(/Lt\.|Mr\. X|played|portray/);
  });
  it("does not reattach dependent awards after dropping their antecedent", () => {
    const result = prepareBiography(
      profile(
        "Example Actor is a director. He directed “First Work” (2010). His greatest achievement was “Second Work”. The film won an award.",
      ),
    );
    expect(result.text).not.toContain("won an award");
  });
  it("requires a retained dated antecedent for relative-year claims", () => {
    expect(
      prepareBiography(
        profile(
          "Example Actor is an actor. The next year, he directed “Another Work”.",
        ),
      ).text,
    ).not.toContain("next year");
    expect(
      prepareBiography(
        profile(
          "Example Actor is an actor. He directed “First Work” (2010). The next year, he directed “Another Work”.",
        ),
      ).text,
    ).toContain("next year");
  });
  it("uses exact person-level roles and released works without inventing a debut, nationality or notability", () => {
    const p = personFixture();
    p.careerCredits = editorialField(
      [
        credit(p),
        {
          ...credit(p, "Future Work", "2030-01-01"),
          titleIdentity: { provider: "TMDB", entity: "movie", id: "13" },
        },
        {
          ...credit(p, "Wrong Person"),
          personIdentity: { ...p.identity, id: "999" },
        },
      ],
      p.provenance,
    );
    const result = prepareBiography(p, [], "2026-11-07");
    expect(result.method).toBe("CREDIT_BASED_FALLBACK");
    expect(result.text).toContain("Earlier Work");
    expect(result.text).not.toMatch(
      /Future Work|Wrong Person|debut|famous|American/,
    );
    expect(result.evidence).toHaveLength(1);
  });
  it("uses only a limited introduction when only current-title credits are available", () => {
    const source = contributorHandoff(),
      p = source.candidate.people[0]!;
    const result = prepareBiography(
      p,
      source.candidate.credits.state === "known"
        ? source.candidate.credits.value
        : [],
    );
    expect(result.text).toBe("Person 1 is a director.");
    expect(result.text).not.toContain(source.candidate.title.title);
    expect(result.warnings.join(" ")).toContain(
      "not a complete career biography",
    );
    const self = contributorHandoff("MOVIE", [
      { id: "1", job: null, type: "CAST", character: "Self" },
    ]);
    expect(
      prepareBiography(
        self.candidate.people[0]!,
        self.candidate.credits.state === "known"
          ? self.candidate.credits.value
          : [],
      ).text,
    ).toBeNull();
  });
  it("cites released works even when undated credits precede them and ignores a mismatched biography source", () => {
    const p = profile("Example Actor is an actor.");
    if (p.biography.state === "known")
      p.biography.provenance = {
        ...p.provenance,
        identity: { ...p.identity, id: "999" },
      };
    p.careerCredits = editorialField(
      [
        ...Array.from({ length: 10 }, (_, index) => ({
          ...credit(p, `Undated ${index}`, null),
          titleIdentity: {
            provider: "TMDB" as const,
            entity: "movie" as const,
            id: String(index + 100),
          },
        })),
        credit(p),
      ],
      p.provenance,
    );
    const result = prepareBiography(p);
    expect(result.method).toBe("CREDIT_BASED_FALLBACK");
    expect(
      result.evidence.some((row) => row.excerpt.includes("Earlier Work")),
    ).toBe(true);
    expect(result.warnings.join(" ")).toContain("different person");
    expect(result.text).not.toContain("Undated");
  });
  it("handles unavailable, mismatched, collective, non-English and excessive sources safely", () => {
    expect(prepareBiography(personFixture()).text).toBeNull();
    const mismatch = profile("Someone Else is an actor.");
    expect(prepareBiography(mismatch).text).toBeNull();
    mismatch.provenance.identity = { ...mismatch.identity, id: "999" };
    expect(prepareBiography(mismatch).warnings.join(" ")).toContain("identity");
    expect(
      prepareBiography(
        profile(
          "Matt and Ross Duffer are American filmmakers. They created a series.",
          "Matt Duffer",
        ),
      ).text,
    ).toBeNull();
    const japanese = prepareBiography(
      profile("日本の俳優として映画やテレビ番組で活動しています。"),
    );
    expect(japanese.quality).toBe("NEEDS_REVIEW");
    expect(japanese.text).toContain("日本");
    expect(prepareBiography(profile("x".repeat(100001))).text).toBeNull();
  });
  it.each(regressions.fixtures)(
    "retains safe source attribution for $name",
    (row) => {
      const p = profile(row.biography, row.name);
      p.identity = { ...p.identity, id: row.id };
      p.provenance = { ...p.provenance, identity: p.identity };
      p.biography = editorialField(row.biography, p.provenance);
      p.careerCredits = editorialField(
        row.credits.map((c, index) => ({
          ...credit(p, c.title, c.year ? `${c.year}-01-01` : null),
          type: c.job === "Actor" ? ("CAST" as const) : ("CREW" as const),
          job: c.job,
          titleIdentity: {
            provider: "TMDB" as const,
            entity:
              c.type === "MOVIE" ? ("movie" as const) : ("series" as const),
            id: c.id || String(index + 1),
          },
        })),
        p.provenance,
      );
      const result = prepareBiography(p, [], regressions.evaluationDate);
      expect(biographyResultSchema.safeParse(result).success).toBe(true);
      expect(result.text).toBeTruthy();
      expect(result.text).not.toMatch(
        /third-highest|varsity|nicotine|cigarettes|2027/,
      );
      if (row.name.includes("Duffer"))
        expect(result.method).toBe("CREDIT_BASED_FALLBACK");
      else expect(result.method).toBe("DETERMINISTIC_EXTRACT");
      if (row.name === "David Duchovny")
        expect(result.text).not.toMatch(/son of|Margaret|Amram/);
      if (row.name === "Brett Gelman")
        expect(result.text).not.toMatch(/all four seasons|boyfriend/);
      if (
        row.name === "Chaitanya Tamhane" &&
        result.text?.includes("At Venice")
      )
        expect(result.text).toMatch(/The Disciple[^.]*\. At Venice/);
      if (row.name === "Steven Williams")
        expect(result.text).not.toMatch(/(?:Lt|Det|Mr)\.$/);
      for (const evidence of result.evidence.filter(
        (e) => e.kind === "PROVIDER_BIOGRAPHY",
      ))
        expect(row.biography).toContain(evidence.excerpt);
    },
  );
});

describe("biography editorial boundaries", () => {
  it("keeps a saved working biography as the main input when source data refreshes", () => {
    const document = initialEditorialDocument(contributorHandoff()),
      person = document.source.people[0]!;
    person.biography = {
      state: "known",
      value: "Original provider biography.",
      certainty: "PROVIDED",
      provenance: person.provenance,
      evidence: ["PROVIDER"],
    };
    document.edits = currentEditorialEdits(document);
    const refreshed = withEditorialPerson(document, {
      person: {
        ...person,
        biography: editorialField(
          "Refreshed provider biography.",
          person.provenance,
        ),
      },
      existingPersonId: null,
    });
    expect(biographyInputField(refreshed, person)).toMatchObject({
      value: "Original provider biography.",
    });
    expect(biographyIsAccepted(refreshed, person)).toBe(false);
  });
  it("saves the filled working input without accepting it and requires accepting the exact final text", () => {
    const document = initialEditorialDocument(contributorHandoff());
    const person = document.source.people[0]!;
    document.biographies = [
      {
        ...prepareBiography(
          person,
          document.source.credits.state === "known"
            ? document.source.credits.value
            : [],
        ),
        id: "00000000-0000-4000-8000-000000000001",
      },
    ];
    document.edits = currentEditorialEdits(document);
    expect(document.edits.changes.people?.[0]?.biography).toMatchObject({
      value: "Person 1 is a director.",
    });
    expect(biographyIsAccepted(document, person)).toBe(false);
    expect(featuredBiographyIssues(document)).toContainEqual({
      code: "FEATURED_BIOGRAPHY_ACCEPTANCE_REQUIRED",
      path: "people.0.biography",
    });
    expect(() =>
      validateEditorialEdits(document, document.edits),
    ).not.toThrow();
    document.edits = editPersonBiography(
      document.edits,
      person,
      "My final biography.",
    );
    expect(acceptedPersonBiography(document, person).state).toBe("missing");
    document.biographyReviews = [
      {
        identity: person.identity,
        proposalId: null,
        method: "MANUAL",
        decision: "ACCEPTED",
        text: "My final biography.",
      },
    ];
    expect(biographyIsAccepted(document, person)).toBe(true);
    document.edits = editPersonBiography(
      document.edits,
      person,
      "A later correction.",
    );
    expect(biographyInputField(document, person)).toMatchObject({
      value: "A later correction.",
    });
    expect(biographyIsAccepted(document, person)).toBe(false);
    expect(acceptedPersonBiography(document, person).state).toBe("missing");
  });
  it("allows incomplete drafts while blocking missing featured biographies in final validation", () => {
    const document = initialEditorialDocument(contributorHandoff());
    expect(() =>
      validateEditorialEdits(document, document.edits),
    ).not.toThrow();
    expect(
      featuredBiographyIssues(document).every(
        (issue) => issue.code === "FEATURED_BIOGRAPHY_REQUIRED",
      ),
    ).toBe(true);
    document.edits.featuredCast = [];
    document.edits.featuredCrew = [];
    expect(featuredBiographyIssues(document)).toEqual([]);
  });
  it("preserves intentional empty biographies while allowing name-only corrections to receive missing details", () => {
    let document = initialEditorialDocument(contributorHandoff());
    const original = document.source.people[0]!;
    document.edits = editPersonBiography(document.edits, original, "");
    document = withEditorialPerson(document, {
      person: {
        ...original,
        biography: editorialField(
          "New provider biography.",
          original.provenance,
        ),
      },
      existingPersonId: null,
    });
    expect(materializeEditorial(document).people[0]!.biography.state).toBe(
      "missing",
    );
    expect(acceptedPersonBiography(document, original).state).toBe("missing");
    expect(
      validateEditorialEdits(document, document.edits).clearedBiographies,
    ).toEqual([original.identity]);
    const forged = structuredClone(document.edits);
    forged.clearedBiographies = [{ ...original.identity, id: "999" }];
    expect(() => validateEditorialEdits(document, forged)).toThrow();
  });
  it("keeps provider suggestions separate from accepted content and preserves manual corrections during refresh", () => {
    let document = initialEditorialDocument(contributorHandoff());
    const original = document.source.people[0]!,
      p = {
        ...original,
        biography: editorialField(
          "Person 1 is a director.",
          original.provenance,
        ),
      };
    document = withEditorialPerson(document, {
      person: p,
      existingPersonId: null,
    });
    expect(acceptedPersonBiography(document, p).state).toBe("missing");
    document.edits.changes.people = [
      {
        ...p,
        biography: editorialField(
          "A manually reviewed biography.",
          p.provenance,
        ),
      },
    ];
    document = withEditorialPerson(document, {
      person: {
        ...p,
        biography: editorialField("New provider text.", p.provenance),
      },
      existingPersonId: null,
    });
    const edited = materializeEditorial(document).people[0]!;
    expect(edited.biography).toMatchObject({
      value: "A manually reviewed biography.",
    });
    expect(acceptedPersonBiography(document, edited).state).toBe("missing");
    document.biographyReviews = [
      {
        identity: edited.identity,
        proposalId: null,
        decision: "ACCEPTED",
        method: "MANUAL",
        text: "A manually reviewed biography.",
      },
    ];
    expect(acceptedPersonBiography(document, edited)).toMatchObject({
      value: "A manually reviewed biography.",
    });
    const forged = structuredClone(document.edits);
    forged.changes.people![0]!.careerCredits = editorialField([], p.provenance);
    expect(() => validateEditorialEdits(document, forged)).toThrow();
  });
});

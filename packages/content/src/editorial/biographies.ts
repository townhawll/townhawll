import type {
  PersonCandidate,
  CreditCandidate,
} from "@townhawll/integrations/catalogue-candidates";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import {
  BIOGRAPHY_RULES_VERSION,
  type BiographyResult,
} from "./biography-contracts.ts";

const words = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const profession =
  /\b(?:actor|actress|director|filmmaker|screenwriter|writer|playwright|composer|musician|singer|producer|cinematographer|editor|animator|choreographer|comedian|presenter|performer|broadcaster|naturalist|narrator|voice artist|sound designer)\b/i;
const career =
  /\b(?:starred|starring|portray\w*|played|playing|appeared|directed|directing|wrote|written|composed|scored|produced|created|creator|works? includes?|credits include|roles include|known for|recognition|debut|career|breakthrough|filmography|nominat\w*|awards?|BAFTA|Emmy|Golden Globe|Filmfare|Academy|trained in acting|film school|films? (?:feature|explore)|works? (?:are|is) (?:noted|known) for)\b/i;
const personal =
  /\b(?:born|birthday|married|wife|husband|spouse|boyfriend|girlfriend|childhood|divorced|arrested|height|varsity|college prize|basketball|nicotine|cigarettes?|addicted)\b|\b(?:his|her|their) (?:parents?|children|father|mother|family)\b|\b(?:son|daughter|brother|sister) of\b/i;
const praise =
  /\b(?:greatest|legendary|superstar|highest-paid|bankable|most talented|critically acclaimed|prestigious|rave reviews|sex symbol|highest.grossing|third.highest|leading filmmaker|blockbusters?|stardom|nationwide fame|pan.indian|finest performances|best actors?|versatility|captivating|rugged charm|unique beauty)\b/i;
const recognition =
  /\b(?:awards?|awarded|accolades?|nominat\w*|won|winner|winning|prizes?|medals?|trophies|laureate|oscars?|BAFTAs?|Emmys?|Grammys?|Tonys?|Golden Globe|Filmfares?|Academy Awards?|honou?rs?|honou?red|recipient|knighted|damehood|CBE)\b/i;
const portrayal =
  /\b(?:portray\w*|played|playing|characters?(?!\s+act(?:or|ress))|voiced|(?<!face and )voices?)\b|\broles?\s+(?:as|of|include|such as)\b|\b(?:debut|fame|part|broke through)\s+as\b|\b(?:starred|appeared|cast)\b[^.!?;]*?\b(?<!such )as\s+(?!well\b)/i;
const training =
  /\b(?:studied|trained|pursued|graduated|read)\b.*\b(?:acting|drama|theatre|theater|filmmaking|film|cinema|screenwriting|directing|music|composition|cinematography|dramatic art|English at|English literature|Arts University)\b/i;
const milestone =
  /\b(?:debut|breakthrough|rose to fame|shot to fame|made (?:him|her|them) famous|career took off|considered (?:to be )?one of|all.time|most.viewed|box.office)\b/i;
const affiliation =
  /\b(?:is|serves as|runs|owns|produces films under)\s+(?:(?:the|a|an)\s+)?(?:president|head|chair|CEO|founder|production company|[A-Z][\w.-]* Films)\b/;
const dependsOnWork =
  /^(?:(?:This|That|The) (?:film|movie|series|show|performance|role|project|work)\b|They (?:feature|include)\b)|\b(?:during this period|during that period|in the following decade)\b|\b(?:the latter|the former|both films|these films|the following year|the next year|that year|the same year)\b|^(?:Together|Subsequently|Thereafter|It)\b/i;
const roleNames: Record<string, string> = {
  cast: "actor",
  director: "director",
  "co-director": "director",
  "series director": "director",
  writer: "writer",
  screenplay: "screenwriter",
  screenwriter: "screenwriter",
  teleplay: "writer",
  creator: "creator",
  showrunner: "showrunner",
  "head writer": "writer",
  producer: "producer",
  "executive producer": "executive producer",
  editor: "editor",
  composer: "composer",
  "original music composer": "composer",
  "director of photography": "cinematographer",
};
const roleFor = (credit: { type: string; job: string | null }) =>
  roleNames[
    credit.type === "CAST"
      ? "cast"
      : credit.type === "CREATOR"
        ? "creator"
        : (credit.job ?? "").toLowerCase()
  ];

function matchesName(
  introduction: string,
  name: string,
  aliases: readonly string[] = [],
) {
  const source = fold(introduction),
    expected = fold(name);
  if (` ${source} `.includes(` ${expected} `)) return true;
  // Provider biographies may expand a middle initial or include a legal middle name.
  // Require matching first/last names and ordered name parts, never surname alone.
  const actual = source.replace(/^(?:dr|mr|ms|mrs) /, "").split(" "),
    parts = expected.split(" ");
  if (
    parts.length < 2 ||
    actual.length > parts.length + 3 ||
    actual.at(-1) !== parts.at(-1)
  )
    return false;
  const matches = (a: string, b: string) =>
    a === b || (b.length === 1 && a.startsWith(b));
  // A legal name can combine the credited surname with an attested given-name spelling.
  if (
    parts.length === 2 &&
    actual.at(-1) === parts[1] &&
    aliases.some((alias) =>
      actual.slice(0, -1).includes(fold(alias).split(" ")[0]!),
    )
  )
    return true;
  if (!matches(actual[0] ?? "", parts[0]!)) return false;
  let offset = 0;
  return parts.every((part) => {
    const index = actual.findIndex(
      (value, index) => index >= offset && matches(value, part),
    );
    if (index < 0) return false;
    offset = index + 1;
    return true;
  });
}

function clean(text: string) {
  return text
    .replace(
      /<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,
      " ",
    )
    .replace(/<\/?(?:p|br|div)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(
      /&(?:amp|quot|apos|nbsp);/g,
      (entity) =>
        ({ "&amp;": "&", "&quot;": '"', "&apos;": "'", "&nbsp;": " " })[
          entity
        ]!,
    )
    .replace(/&#(x[\da-f]+|\d+);/gi, (all, code: string) => {
      const number =
        code[0]!.toLowerCase() === "x"
          ? parseInt(code.slice(1), 16)
          : Number(code);
      return number > 0 &&
        number <= 0x10ffff &&
        !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number)
        : all;
    })
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
    .replace(
      /\*\*([^*\n]+)\*\*|__([^_\n]+)__/g,
      (_all, bold: string | undefined, underline: string | undefined) =>
        bold ?? underline ?? "",
    )
    .replace(/(?<![\p{L}\p{N}])\*([^*\n]+)\*(?![\p{L}\p{N}])/gu, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[\d+\]/g, "")
    .replace(/\r/g, "")
    .trim();
}
function complete(text: string) {
  return (
    /[.!?。！？]["”’')\]]*$/.test(text) &&
    !/(?:\.{2,}|…)\s*["”’']*$/.test(text) &&
    (text.match(/\(/g)?.length ?? 0) === (text.match(/\)/g)?.length ?? 0) &&
    (text.match(/"/g)?.length ?? 0) % 2 === 0 &&
    (text.match(/“/g)?.length ?? 0) === (text.match(/”/g)?.length ?? 0)
  );
}
function sentences(source: string) {
  const result: { original: string; paragraph: number }[] = [];
  source.split(/\n+/).forEach((paragraph, index) => {
    let pending = "";
    for (const { segment } of new Intl.Segmenter("en", {
      granularity: "sentence",
    }).segment(paragraph)) {
      const next = segment.trim();
      const abbreviation =
        /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Lt|Capt|Col|Sgt|Det|Insp|Bros|vs)\.$|(?:^|\s)[A-Z]\.$|(?:[A-Z]\.){2,}$/u.test(
          pending,
        ) && !/\bU\.[SK]\.$/.test(pending);
      if (
        pending &&
        complete(pending) &&
        !abbreviation &&
        !/^(?:\(\d{4}\)|\p{Ll}|and\b|or\b)/u.test(next)
      ) {
        result.push({ original: pending, paragraph: index });
        pending = "";
      }
      pending = pending ? `${pending} ${next}` : next;
    }
    if (pending) result.push({ original: pending, paragraph: index });
  });
  return result;
}
function careerClause(text: string, name: string) {
  // Keep independently readable career clauses when removing personal or recognition details.
  let cleaned = text
    .replace(/\s*\(born\s+[^()]*\d{4}[^()]*\)/gi, "")
    .replace(/,\s*born\s+[^,]*\d{4},/gi, "")
    .replace(/\s*\([^()]*[ˈˌɐ-ʯ][^()]*\)/g, "")
    .replace(/\s+and is married to[^.!?]*([.!?])$/i, "$1")
    .replace(/\s+/g, " ")
    .trim();
  // An explicit training clause is useful when a personal transition loses its antecedent.
  cleaned = cleaned.replace(
    /^Returning (?:home|to [^,]+), (he|she|they) [^.]*? while attending ((?:acting|drama|theat(?:er|re)) classes[^.!?]*)\.$/i,
    (_, subject: string, classes: string) =>
      `${subject[0]!.toUpperCase()}${subject.slice(1)} attended ${classes}.`,
  );
  if (personal.test(cleaned) && training.test(cleaned)) {
    const subjects = [
      fold(name),
      fold(name).split(" ").at(-1),
      "he",
      "she",
      "they",
    ];
    for (const match of cleaned.matchAll(/(?:^|[,;])\s*([^,;]+)/g)) {
      const clause = match[1]!,
        verb = /\b(?:studied|trained|pursued|graduated|read)\b/i.exec(clause);
      if (verb && subjects.includes(fold(clause.slice(0, verb.index)))) {
        cleaned = cleaned
          .slice(match.index + match[0].indexOf(clause))
          .replace(/^\p{Ll}/u, (c) => c.toUpperCase());
        break;
      }
    }
  }
  cleaned = cleaned
    .replace(/\bthe critically acclaimed (?=[A-Z])/g, "")
    .replace(
      /\b(?:Academy Award-winning|critically acclaimed|commercially successful|illustrious|iconic)\s+/gi,
      "",
    )
    .replace(/,\s+(?:an?|the) award.winning [^.!?]+(?=[.!?]$)/i, "")
    .replace(/, a star of (?=[^.!?]+[.!?]$)/i, " and worked in ")
    .replace(/\bvery successful (?=\d{4}\s|television|film)/i, "")
    .replace(/\brespected (?=face and voice)/i, "")
    .replace(
      /^Before ([^,]+), also (served|worked)\b/i,
      (_, lead: string, verb: string) => `Before ${lead}, ${name} ${verb}`,
    )
    .replace(
      /\b(?:his|her|their) (?:husband|wife|spouse),\s*([\p{Lu}][\p{L}.-]+(?: [\p{Lu}][\p{L}.-]+)+)(?:,|(?=[.!?]$))/gu,
      "$1",
    )
    .replace(/,?\s+(?:which|who) (?:have|has) grossed\b.*$/i, ".")
    .replace(
      /,\s*(?:which won|winning|earning (?:a|an|the))\b[^,]+(?=[.!?]$)/i,
      "",
    )
    .replace(/, (?:the world-leading|one of the (?:most|best))\b.*$/i, ".")
    .replace(/,?\s+(?:and )?which (?:won|earned)\b.*$/i, (clause) =>
      recognition.test(clause) && !/, and (?:he|she|they) /i.test(clause)
        ? "."
        : clause,
    )
    .replace(/appeared in a performance in /g, "appeared in ")
    .replace(/, which was a box.office success[.!]$/i, ".")
    .replace(/\s+and (?:actively )?engages in philanthropic work,.*$/i, ".")
    .replace(/^Known as "[^"]+"[^,]*,\s*/i, "");
  const secondPredicate =
    /, and (?:had|appeared|played|portrayed|voiced)\b/i.exec(cleaned);
  if (secondPredicate && portrayal.test(cleaned.slice(secondPredicate.index))) {
    const first = cleaned.slice(0, secondPredicate.index);
    if (career.test(first) && !portrayal.test(first)) cleaned = first + ".";
  }
  if (recognition.test(cleaned)) {
    // Remove attached recognition clauses, keeping the independently readable career statement.
    // A relative clause can interrupt a list. Preserve the following coordinated item.
    cleaned = cleaned.replace(
      /, for which (?:he|she|they) (?:won|earned|received) [^,]+, and /gi,
      ", and ",
    );
    cleaned = cleaned.replace(
      /,?\s+(?:for which (?:he|she|they) (?:also )?(?:received|won|earned|shared)|earning (?:him|her|them)|which (?:earned|won) (?:him|her|them)|and (?:(?:he|she|they) )?(?:received|won|earned))\b.*$/i,
      ".",
    );
  }
  return cleaned;
}

/** Preserve named professional acts explicitly introduced as the performer's own alter egos. */
function performerPersonas(text: string) {
  const credit =
    /,\s*(?:perhaps )?best known for (?:his|her|their) ((?:on-stage and television |stage and television |stage |television )?alter egos?)\s+(.+)$/i.exec(
      text,
    );
  if (!credit) return text;
  const names = [credit[2]!, /,\s*and\s+(.+)$/u.exec(credit[2]!)?.[1] ?? ""]
    .map(
      (item) =>
        /^["“]?(\p{Lu}[\p{L}’'-]*(?: \p{Lu}[\p{L}’'-]*){0,4})(?=["”,.!?]|\s+(?:and|a|an|the)\b)/u.exec(
          item,
        )?.[1],
    )
    .filter((name): name is string => !!name);
  return names.length
    ? `${text.slice(0, credit.index)}, known for ${names.length === 1 ? "the alter ego" : "the alter egos"} ${names.join(" and ")}.`
    : text;
}

function introductionText(text: string, name: string) {
  const match = /\b(is|was)\s+(an?|the)\s+(.+)$/i.exec(text);
  if (!match) return text;
  let tail = match[3]!.replace(
    /\b(?:award.winning|renowned|acclaimed|celebrated|versatile|talented)\s+/gi,
    "",
  );
  if (
    portrayal.test(tail) ||
    recognition.test(tail) ||
    praise.test(tail) ||
    milestone.test(tail)
  ) {
    const job = profession.exec(tail);
    if (!job) return text;
    // Keep only the independently readable identity clause; never rewrite a portrayal into a fact.
    tail = `${tail.slice(0, job.index + job[0].length)}.`;
  }
  const article =
    match[2] !== "the" && match[3]!.split(/\s+/)[0] !== tail.split(/\s+/)[0]
      ? /^(?:[aeiou]|honest|honou?r)/i.test(tail) &&
        !/^(?:european|united|university|one)\b/i.test(tail)
        ? "an"
        : "a"
      : match[2];
  return `${name} ${match[1]} ${article} ${tail}`;
}

function mentionsTitle(text: string, title: string) {
  if (title.length <= 3)
    return text.includes(`“${title}”`) || text.includes(`"${title}"`);
  return ` ${fold(text)} `.includes(` ${fold(title)} `);
}

/** Pure, bounded extraction and verified-credit templates. Never calls a model or provider. */
export function prepareBiography(
  person: PersonCandidate,
  context: readonly CreditCandidate[] = [],
  evaluationDate = person.provenance.fetchedAt.slice(0, 10),
): BiographyResult {
  const result: BiographyResult = {
    version: 1,
    rulesVersion: BIOGRAPHY_RULES_VERSION,
    identity: person.identity,
    method: "UNAVAILABLE",
    quality: "UNAVAILABLE",
    completeness: "INSUFFICIENT_INFORMATION",
    text: null,
    canonicalPersonId: null,
    provenance: person.provenance,
    evidence: [],
    warnings: [],
  };
  const key = providerIdentityKey(person.identity);
  if (
    providerIdentityKey(person.provenance.identity) !== key ||
    !person.name.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(evaluationDate)
  ) {
    result.warnings.push(
      "Person identity or evaluation date is invalid; preparation was skipped.",
    );
    return result;
  }
  const sourceMatches =
    person.biography.state !== "known" ||
    providerIdentityKey(person.biography.provenance.identity) === key;
  if (!sourceMatches)
    result.warnings.push(
      "Biography source belongs to a different person and was ignored.",
    );
  const raw =
    sourceMatches && person.biography.state === "known"
      ? person.biography.value
      : "";
  if (raw.length > 100_000) {
    result.quality = "NEEDS_REVIEW";
    result.warnings.push(
      "Source exceeds the processing bound; no prose was silently truncated.",
    );
    return result;
  }
  const source = clean(raw),
    rows = sentences(source);
  if (rows.length > 400) {
    result.quality = "NEEDS_REVIEW";
    result.warnings.push("Long source requires manual review.");
    return result;
  }
  const nonLatin = (
    source.match(
      /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/gu,
    ) ?? []
  ).filter((value) => /\p{L}/u.test(value)).length;
  if (source && nonLatin > (source.match(/\p{L}/gu)?.length ?? 0) * 0.4) {
    if (source.length <= 1800 && complete(source)) {
      result.text = source.replace(/\s+/g, " ");
      result.method = "SOURCE_PRESERVED";
      result.completeness = "SHORT_INTRODUCTION";
      result.evidence = [{ kind: "PROVIDER_BIOGRAPHY", excerpt: source }];
    }
    result.quality = "NEEDS_REVIEW";
    result.warnings.push(
      "Non-English source needs language-aware editorial review; no translation was generated.",
    );
    return result;
  }
  const credits =
    person.careerCredits?.state === "known"
      ? person.careerCredits.value.filter(
          (credit) =>
            providerIdentityKey(credit.personIdentity) === key &&
            providerIdentityKey(credit.provenance.identity) === key &&
            !/\b(?:self|himself|herself|archive footage|uncredited)\b/i.test(
              credit.characterName ?? "",
            ) &&
            !/^(?:thanks|special thanks)$/i.test(credit.job ?? ""),
        )
      : [];
  const released = credits.filter(
    (credit) =>
      credit.releaseDate !== null && credit.releaseDate <= evaluationDate,
  );
  // Match the particular mention, not every production with a similar title.
  function creditsIn(text: string, warnOnAmbiguity = false) {
    if (
      /\b(?:Broadway|West End|theatrical production|stage play)\b/i.test(text)
    )
      return [];
    const spans = credits
      .flatMap((credit) => {
        if (credit.releaseDate && credit.releaseDate > evaluationDate)
          return [];
        const literal = credit.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(
          `(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`,
          "giu",
        );
        return Array.from(text.matchAll(pattern)).flatMap((match) => {
          const start = match.index,
            end = start + match[0].length;
          if (credit.title.length <= 3 && !mentionsTitle(text, credit.title))
            return [];
          return [{ credit, start, end }];
        });
      })
      .sort((a, b) => a.start - b.start || b.end - a.end);
    const matches = new Map<string, (typeof credits)[number]>();
    let covered = -1;
    for (let i = 0; i < spans.length;) {
      const first = spans[i++]!;
      const options = [first.credit];
      while (spans[i]?.start === first.start && spans[i]?.end === first.end)
        options.push(spans[i++]!.credit);
      if (first.start < covered) continue;
      covered = first.end;
      const year = /^["”’']?\s*\((\d{4})/.exec(text.slice(first.end))?.[1];
      const preceding = text.slice(0, first.start);
      const medium = /\b(?:film|movie)\s+["“]?$/i.test(preceding)
        ? "movie"
        : /\b(?:series|sitcom)\s+["“]?$/i.test(preceding)
          ? "series"
          : null;
      const eligible = options.filter(
        (c) =>
          (!medium || c.titleIdentity.entity === medium) &&
          (!year ||
            c.releaseDate?.startsWith(year) ||
            (medium === "series" &&
              c.releaseDate &&
              c.releaseDate.slice(0, 4) <= year &&
              /^["”’']?\s*\(\d{4}[–-]\d{4}\)/.test(text.slice(first.end))) ||
            (!c.releaseDate && options.length === 1)),
      );
      if (
        new Set(eligible.map((c) => providerIdentityKey(c.titleIdentity)))
          .size !== 1
      ) {
        const warning =
          "A title mention could not be matched to a single production and date.";
        if (warnOnAmbiguity && !result.warnings.includes(warning))
          result.warnings.push(warning);
        continue;
      }
      // Several jobs can attach to a single title. Do not use an arbitrary job as evidence.
      const castClaim =
        /\b(?:portrayed|played|playing|starred|appeared|performance as)\b/i.test(
          text,
        );
      const candidates = castClaim
        ? eligible.filter((c) => c.type === "CAST")
        : eligible;
      if (!candidates.length) continue;
      const credit = candidates[0]!;
      matches.set(providerIdentityKey(credit.titleIdentity), credit);
    }
    return [...matches.values()];
  }
  const examples = (candidates: typeof credits) =>
    candidates
      .filter(
        (c, i) =>
          candidates.findIndex(
            (other) =>
              providerIdentityKey(other.titleIdentity) ===
              providerIdentityKey(c.titleIdentity),
          ) === i,
      )
      .slice(0, 3);
  const renderWork = (c: (typeof credits)[number]) =>
    `“${c.title}”${c.titleIdentity.entity === "movie" && c.releaseDate ? ` (${c.releaseDate.slice(0, 4)})` : ""}`;
  const workEvidence = (credit: (typeof credits)[number]) => {
    const roles = new Set(
      credits
        .filter(
          (c) =>
            providerIdentityKey(c.titleIdentity) ===
            providerIdentityKey(credit.titleIdentity),
        )
        .map((c) => (c.type === "CAST" ? "Cast" : (c.job ?? "Crew"))),
    );
    return {
      kind: "CAREER_CREDIT" as const,
      titleIdentity: credit.titleIdentity,
      excerpt: `${[...roles].join(", ")}: ${credit.title}${credit.releaseDate ? ` (${credit.releaseDate})` : ""}`,
    };
  };
  const join = (parts: string[]) =>
    parts.length <= 2
      ? parts.join(" and ")
      : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const workList = (entries: typeof credits) =>
    `Screen credits include ${join(entries.map(renderWork))}.`;
  const cited = new Map<string, (typeof credits)[number]>();
  function titleFocusedSentence(original: string, entries: typeof credits) {
    const subject = /^(?:she|her)\b/i.test(original)
      ? "Her"
      : /^(?:he|his)\b/i.test(original)
        ? "His"
        : /^(?:they|their)\b/i.test(original)
          ? "Their"
          : `${person.name}'s`;
    const medium = entries.every(
      (credit) => credit.titleIdentity.entity === "movie",
    )
      ? "film"
      : entries.every((credit) => credit.titleIdentity.entity === "series")
        ? "television"
        : "screen";
    return `${subject} ${medium} work includes ${join(entries.map(renderWork))}.`;
  }
  const seen = new Set<string>(),
    retained: { original: string; text: string; focused?: typeof credits }[] =
      [];
  let previousIndex = -1,
    previousParagraph = -1,
    hasIdentity = false,
    usedWords = 0;
  const collective =
    /\b(?:brothers|sisters|duo|pair|collective)\b.*\bare\b|\band\b.+\bare\s+(?:\w+\s+)?(?:filmmakers|writers|directors|producers)\b/i.test(
      rows[0]?.original ?? "",
    );
  if (collective)
    result.warnings.push(
      "Collective biography was not assigned to an individual; only verified individual credits may be used.",
    );
  for (const [index, row] of rows.entries()) {
    if (collective) break;
    let text = careerClause(row.original, person.name);
    let focused: typeof credits | undefined;
    // Inverted professional-name introductions put the verified alias after the occupation.
    const aliasIntro =
      /^.+?,\s+(an? [^,]+),\s+is (?:professionally )?known as (.+?)\.$/i.exec(
        text,
      );
    if (
      aliasIntro &&
      fold(aliasIntro[2]!) === fold(person.name) &&
      profession.test(aliasIntro[1]!)
    )
      text = `${person.name} is ${aliasIntro[1]}.`;
    text = text.replace(/,\s*(?:ACE|ASC|BSC),\s+(?=is|was)/g, " ");
    const introduction =
      text.split(/\b(?:is|was|has|began|made|works?)\b/i)[0] ?? "";
    const named =
      matchesName(introduction, person.name, person.aliases) ||
      person.aliases?.some((alias) => matchesName(introduction, alias)) ||
      (person.originalName.state === "known" &&
        matchesName(introduction, person.originalName.value));
    const identity =
      named &&
      /\b(?:is|was)\s+(?:an?|the)\b/i.test(text) &&
      profession.test(text);
    const namedTraining = named && training.test(text);
    if (identity) text = introductionText(performerPersonas(text), person.name);
    const existingCredits =
      !identity &&
      /\b(?:known for|credits include|roles in|work includes)\b/i.test(text)
        ? creditsIn(text)
        : [];
    if (
      !identity &&
      (portrayal.test(text) ||
        recognition.test(text) ||
        praise.test(text) ||
        existingCredits.length > 3)
    ) {
      let remaining = Math.min(3, 6 - cited.size);
      const entries = creditsIn(text, true)
        .sort(
          (a, b) =>
            fold(text).indexOf(fold(a.title)) -
            fold(text).indexOf(fold(b.title)),
        )
        .filter((credit) => {
          if (cited.has(providerIdentityKey(credit.titleIdentity)))
            return false;
          return remaining-- > 0;
        });
      if (entries.length) {
        text = titleFocusedSentence(text, entries);
        focused = entries;
      }
    }
    const claims = credits.reduce(
      (value, credit) => value.split(credit.title).join("[work]"),
      text,
    );
    const plain = claims.replace(/[“"][^”"]+[”"]/g, "[work]");
    const future =
      [...plain.matchAll(/\b(?:19|20|21)\d{2}\b/g)].some(
        (match) => Number(match[0]) > Number(evaluationDate.slice(0, 4)),
      ) ||
      /\b(?:currently|presently|recently|upcoming|scheduled|slated|will (?:also )?(?:star|play|appear|direct))\b/i.test(
        plain,
      );
    const dependent =
        dependsOnWork.test(plain) ||
        /^(?:his|her|their|[\p{L}’' -]+['’]s) (?:supporting |lead |leading |title )?role,\s*(?:however|though|nevertheless),/iu.test(
          plain,
        ) ||
        /\bof (?:the|that|this) (?:show|series|film|movie)\b/i.test(plain),
      yearDependent = /\b(?:following|next|same|that) year\b/i.test(plain);
    const previous = retained.at(-1);
    const unsafe =
      row.original.length > 4000 ||
      !complete(text) ||
      /^(?:\(\d{4}\)|[,;])/i.test(text) ||
      /^(?:Returning (?:home|to\b)|(?:Set|Taking place) in .+\b(?:the|this|that) (?:film|series|show|story)\b)/i.test(
        plain,
      ) ||
      /\b(?:described|called|compared|hailed|praised)\b.*\b(?:the most|since|second only to)\b/i.test(
        row.original,
      ) ||
      /\b(?:widely (?:considered|regarded)|one of (?:the |Bollywood.s )?(?:most|leading|best)|earning widespread acclaim)\b/i.test(
        plain,
      ) ||
      personal.test(plain) ||
      praise.test(claims) ||
      portrayal.test(claims) ||
      recognition.test(claims) ||
      /description above|from wikipedia|licensed under|free encyclopedia/i.test(
        plain,
      ) ||
      future ||
      (!identity &&
        !focused &&
        !career.test(plain) &&
        !profession.test(plain) &&
        !training.test(plain) &&
        !/\b(?:films?|cinema|television|stage|theatre|theater|productions?|acting|directorial|roles?|performances?|choreograph\w*|judge|president|collaborat\w*|broadcast\w*|attended (?:acting|drama|theat(?:er|re)) classes|served as)\b/i.test(
          plain,
        )) ||
      (!hasIdentity && !identity && !namedTraining) ||
      (dependent &&
        (previousIndex !== index - 1 ||
          previousParagraph !== row.paragraph ||
          !previous ||
          previous.focused !== undefined ||
          !career.test(previous.text))) ||
      (yearDependent && !/\b(?:19|20)\d{2}\b/.test(previous?.text ?? ""));
    if (unsafe) {
      if (
        hasIdentity &&
        ((dependent &&
          !recognition.test(row.original) &&
          !praise.test(row.original)) ||
          !complete(text) ||
          portrayal.test(claims) ||
          /^\(\d{4}\)/.test(text))
      ) {
        if (!result.warnings.length)
          result.warnings.push(
            "Some career prose could not be safely separated and needs editorial review.",
          );
      }
      continue;
    }
    if (seen.has(fold(text))) continue;
    if (usedWords + words(text) > 120 || retained.length >= 6) continue;
    retained.push({
      original: row.original,
      text,
      ...(focused ? { focused } : {}),
    });
    seen.add(fold(text));
    usedWords += words(text);
    previousIndex = index;
    previousParagraph = row.paragraph;
    hasIdentity ||= identity || namedTraining;
    for (const credit of creditsIn(text))
      if (cited.size < 6)
        cited.set(providerIdentityKey(credit.titleIdentity), credit);
  }
  if (retained.length) {
    const prose: string[] = [];
    for (let index = 0; index < retained.length; index++) {
      const row = retained[index]!;
      if (!row.focused) {
        prose.push(row.text);
        continue;
      }
      const entries = [...row.focused];
      while (retained[index + 1]?.focused)
        entries.push(...retained[++index]!.focused!);
      const representative = entries.slice(0, 3);
      const differentMedium = entries
        .slice(3)
        .find((credit) =>
          representative.every(
            (picked) =>
              picked.titleIdentity.entity !== credit.titleIdentity.entity,
          ),
        );
      if (differentMedium) representative.push(differentMedium);
      prose.push(titleFocusedSentence(row.original, representative));
    }
    usedWords = words(prose.join(" "));
    result.text = prose.join(" ");
    const sparse = prose.length === 1 && !cited.size && usedWords < 35;
    const sourceNamesWork =
      sparse &&
      (credits.some((c) => mentionsTitle(source, c.title)) ||
        /\b(?:stage|theatre|Broadway)\b/i.test(source));
    const additionalWorks = sparse
      ? examples(
          sourceNamesWork
            ? rows.flatMap((row) => creditsIn(row.original))
            : released,
        )
      : [];
    const list = workList(additionalWorks);
    const appended =
      additionalWorks.length > 0 && usedWords + words(list) <= 120;
    if (appended) {
      result.text += ` ${list}`;
      for (const credit of additionalWorks)
        cited.set(providerIdentityKey(credit.titleIdentity), credit);
    }
    result.method =
      !appended &&
      retained.length === rows.length &&
      retained.every((row) => row.text === row.original)
        ? "SOURCE_PRESERVED"
        : "DETERMINISTIC_EXTRACT";
    const hasNarrative = retained.some(
      (row, index) => index > 0 && !row.focused,
    );
    result.completeness =
      hasNarrative && usedWords >= 35
        ? "PROFESSIONAL_BIOGRAPHY"
        : "SHORT_INTRODUCTION";
    if (prose.some((text) => affiliation.test(text)))
      result.warnings.push(
        "Confirm the current professional affiliation before accepting.",
      );
    if (
      prose.filter((sentence) =>
        /\b(?:film|television|screen) work includes\b/.test(sentence),
      ).length > 1 ||
      /\b(?:finest|best-selling|critically panned|world-leading)\b/i.test(
        result.text,
      )
    )
      result.warnings.push(
        "Review the career summary for list-heavy or evaluative wording.",
      );
    result.quality = result.warnings.length
      ? "NEEDS_REVIEW"
      : hasNarrative ||
          (!appended && retained.every((row) => !row.focused) && usedWords >= 8)
        ? "GOOD"
        : "SHORT";
    result.evidence = retained.map((row) => ({
      kind: "PROVIDER_BIOGRAPHY",
      excerpt: row.original,
    }));
    result.evidence.push(
      ...[...cited.values()]
        .filter((credit) => mentionsTitle(result.text ?? "", credit.title))
        .map(workEvidence),
    );
    if (retained.length < rows.length)
      result.warnings.push(
        "Character portrayals, award claims, personal, promotional, incomplete, repeated or context-dependent statements were omitted.",
      );
    return result;
  }
  const usable = credits.filter(
    (credit) =>
      credit.releaseDate === null || credit.releaseDate <= evaluationDate,
  );
  const current = context.filter(
    (credit) =>
      providerIdentityKey(credit.personIdentity) === key &&
      !/\b(?:self|himself|herself|archive footage|uncredited)\b/i.test(
        credit.characterName ?? "",
      ),
  );
  const careerRoles = usable.filter((credit) => !!roleFor(credit)),
    roleCredits = careerRoles.length
      ? careerRoles
      : current.filter((credit) => !!roleFor(credit)),
    roles = [
      ...new Set(
        roleCredits.map(roleFor).filter((role): role is string => !!role),
      ),
    ].slice(0, 3);
  if (roles.length) {
    const tense =
      person.deathday.state === "known" &&
      person.deathday.value <= evaluationDate
        ? "was"
        : "is";
    result.text = `${person.name} ${tense} ${/^[aeiou]/i.test(roles[0]!) ? "an" : "a"} ${join(roles)}.`;
    const relevant = examples(
      released.filter((c) => roles.includes(roleFor(c) ?? "")),
    );
    if (relevant.length) {
      const jobs = roles.filter((role) =>
        relevant.some((c) => roleFor(c) === role),
      );
      const examplesByJob = jobs.map(
        (job) =>
          `${join(relevant.filter((c) => roleFor(c) === job).map(renderWork))} as ${/^[aeiou]/i.test(job) ? "an" : "a"} ${job}`,
      );
      result.text +=
        " " +
        (roles.length === 1
          ? workList(relevant)
          : `Credits include ${examplesByJob.join("; ")}.`);
    }
    result.method = "CREDIT_BASED_FALLBACK";
    result.quality = raw && sourceMatches ? "NEEDS_REVIEW" : "SHORT";
    if (result.quality === "NEEDS_REVIEW")
      result.warnings.push(
        "Provider prose was available but could not be retained; compare the original before accepting.",
      );
    result.completeness = "SHORT_INTRODUCTION";
    // Cite each rendered work and role, including works appearing late in a provider list.
    const evidence = [
      ...relevant,
      ...roles.flatMap((role) => {
        const credit = roleCredits.find((credit) => roleFor(credit) === role);
        return credit ? [credit] : [];
      }),
    ].map((credit) =>
      "titleIdentity" in credit
        ? {
            kind: "CAREER_CREDIT" as const,
            titleIdentity: credit.titleIdentity,
            excerpt: `${credit.type === "CAST" ? "Cast" : (credit.job ?? "Crew")}: ${credit.title}${credit.releaseDate ? ` (${credit.releaseDate})` : ""}`,
          }
        : {
            kind: "CURRENT_TITLE_CREDIT" as const,
            excerpt:
              credit.type === "CAST"
                ? "Verified cast credit"
                : (credit.job ?? "Verified crew credit"),
          },
    );
    result.evidence = [
      ...new Map(evidence.map((row) => [JSON.stringify(row), row])).values(),
    ];
    if (!careerRoles.length) {
      result.warnings.push(
        usable.length
          ? "Professional roles are supported only by current-title credits; career information is incomplete."
          : "Only current-title credit context is available; this is not a complete career biography.",
      );
    }
  } else
    result.warnings.push(
      "No complete professional biography or usable verified career credit is available.",
    );
  return result;
}

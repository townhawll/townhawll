import type { EditorialCandidate } from "./contracts.ts";

const format = {
  MOVIE:
    "Movie: establish the premise, then the central conflict or situation, then a distinctive hook grounded in that premise. Use character names and setting where they clarify who does what. For documentaries, anthologies or experimental films, lead with the subject or organizing idea and what the film explores.",
  SERIES:
    "Series: establish the overall premise, then the defining conflict or recurring concept, then what makes it distinctive. Describe the series as a whole and keep later seasons, individual episodes and character fates out of the overview. A sitcom can lead with its recurring setup, an anthology with its unifying idea, and a documentary or reality series with its subject or format.",
  GAME: "Game: establish the premise, setting or concept, then describe what the player actually does and what defines the experience. Balance supported narrative with concrete mechanics, objectives or systems. For strategy, racing, simulation, sports, sandbox or multiplayer games, lead with the core activity or objective when it is more informative than a story. Do not invent mechanics, modes or features.",
} satisfies Record<EditorialCandidate["title"]["type"], string>;

export function overviewWritingGuide(
  type: EditorialCandidate["title"]["type"],
) {
  return [
    "Write a polished, spoiler-free English overview in one cohesive paragraph. Aim for about 300–650 characters, including spaces, when reliable evidence supports it. Shorter, specific prose is preferable to padding. Use clear, direct language and fresh wording. Avoid promotional claims, generic hooks like 'a thrilling journey', filler, repetitive transitions and unnecessary repetition of names.",
    format[type],
    "Treat that structure as flexible guidance, not a sentence template. Use a specific supported hook where one exists. Focus on what characters set out to do or what players do, leaving the outcome open even when a source reveals it. Avoid major twists, character deaths, endings and unsupported speculation. Preserve the facts, chronology and relationships. If reliable details are too sparse for a meaningful overview, say so. Keep citations and research notes outside the overview text.",
  ].join("\n");
}

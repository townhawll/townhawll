import type { GameChildReference } from "@townhawll/content/game-child-contracts";

export const gameChildrenEndpoint = "/api/content/game-children";
export const gameDraftEndpoint = "/api/content/drafts";
export const gameContentTab = "Versions & Additional Content";
export const destinationLabels = {
  TITLE: "Canonical title",
  GAME_VERSION: "Game version",
  GAME_EDITION: "Game edition",
  GAME_ADD_ON: "Game add-on",
} as const;

export function gameChildHref(
  parentTitleId: string,
  child: GameChildReference,
) {
  const query = new URLSearchParams({
    section: "game-content",
    destination: child.destination,
    child: child.id,
  });
  return `/content/catalogue/${encodeURIComponent(parentTitleId)}?${query}`;
}

export class GameContentRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function gameContentRequest<T>(
  endpoint: string,
  command: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
    ...(signal && { signal }),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (
    !payload ||
    typeof payload !== "object" ||
    !response.ok ||
    !("data" in payload) ||
    !("ok" in payload) ||
    !payload.ok
  ) {
    const error =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "The request failed. Your edits are still on this page.";
    const code =
      payload &&
      typeof payload === "object" &&
      "code" in payload &&
      typeof payload.code === "string"
        ? payload.code
        : undefined;
    throw new GameContentRequestError(error, code);
  }
  return payload.data as T;
}

"use client";

import type {
  PeopleApiResponse,
  PeopleCreateRequest,
  PeopleDiscovery,
  PersonDetails,
  PersonMutationRequest,
  PersonMutationResult,
  PersonSaved,
} from "@townhawll/content/people-contracts";

export class PeopleClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly personId?: string,
  ) {
    super(message);
  }
}

async function parsePeopleResponse<T>(response: Response): Promise<T> {
  const payload = (await response
    .json()
    .catch(() => null)) as PeopleApiResponse<T> | null;
  if (payload?.ok) return payload.data;
  throw new PeopleClientError(
    payload && !payload.ok ? payload.code : "REQUEST_FAILED",
    payload && !payload.ok
      ? payload.error
      : "The people request could not be completed.",
    payload && !payload.ok ? payload.personId : undefined,
  );
}

export async function discoverProviderPeople(
  query: string,
  page = 1,
  signal?: AbortSignal,
): Promise<PeopleDiscovery> {
  const params = new URLSearchParams({ q: query, page: String(page) });
  const response = await fetch(`/api/content/people/discover?${params}`, {
    ...(signal ? { signal } : {}),
  });
  return parsePeopleResponse<PeopleDiscovery>(response);
}

export async function createOrImportPerson(
  body: PeopleCreateRequest,
): Promise<PersonSaved> {
  const response = await fetch("/api/content/people", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return parsePeopleResponse<PersonSaved>(response);
}

export async function fetchPersonDetails(
  personId: string,
  page = 1,
  pageSize = 25,
  signal?: AbortSignal,
): Promise<PersonDetails> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  const response = await fetch(
    `/api/content/people/${encodeURIComponent(personId)}?${params}`,
    { ...(signal ? { signal } : {}) },
  );
  return parsePeopleResponse<PersonDetails>(response);
}

export async function mutatePerson<
  Action extends PersonMutationRequest["action"],
>(
  personId: string,
  body: Extract<PersonMutationRequest, { action: Action }>,
): Promise<PersonMutationResult<Action>> {
  const response = await fetch(
    `/api/content/people/${encodeURIComponent(personId)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return parsePeopleResponse<PersonMutationResult<Action>>(response);
}

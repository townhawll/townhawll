import { peopleAdmin } from "@townhawll/content/people-admin";
import {
  peopleCreateRequest,
  peopleListQuery,
} from "@townhawll/content/people-contracts";
import { parsePeopleInput, peopleResponse, readPeopleBody } from "./_shared";

export const runtime = "nodejs";

export function GET(request: Request) {
  return peopleResponse(request, (staff) =>
    peopleAdmin.list(
      staff,
      parsePeopleInput(
        peopleListQuery,
        Object.fromEntries(new URL(request.url).searchParams),
      ),
    ),
  );
}

export function POST(request: Request) {
  return peopleResponse(request, async (staff, requestId) =>
    peopleAdmin.create(
      staff,
      parsePeopleInput(peopleCreateRequest, await readPeopleBody(request)),
      requestId,
    ),
  );
}

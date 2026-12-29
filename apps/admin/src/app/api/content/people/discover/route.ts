import { peopleAdmin } from "@townhawll/content/people-admin";
import { peopleDiscoveryQuery } from "@townhawll/content/people-contracts";
import { parsePeopleInput, peopleResponse } from "../_shared";

export const runtime = "nodejs";

export function GET(request: Request) {
  return peopleResponse(request, (staff) =>
    peopleAdmin.discover(
      staff,
      parsePeopleInput(
        peopleDiscoveryQuery,
        Object.fromEntries(new URL(request.url).searchParams),
      ),
    ),
  );
}

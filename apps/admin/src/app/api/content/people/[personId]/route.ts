import { after } from "next/server";
import { peopleAdmin } from "@townhawll/content/people-admin";
import {
  personDetailQuery,
  personIdSchema,
  personMutationRequest,
} from "@townhawll/content/people-contracts";
import { parsePeopleInput, peopleResponse, readPeopleBody } from "../_shared";

export const runtime = "nodejs";
type Context = { params: Promise<{ personId: string }> };

export function GET(request: Request, context: Context) {
  return peopleResponse(request, async (staff) =>
    peopleAdmin.read(
      staff,
      parsePeopleInput(personIdSchema, (await context.params).personId),
      parsePeopleInput(
        personDetailQuery,
        Object.fromEntries(new URL(request.url).searchParams),
      ),
    ),
  );
}

export function POST(request: Request, context: Context) {
  return peopleResponse(request, async (staff, requestId) =>
    peopleAdmin.mutate(
      staff,
      parsePeopleInput(personIdSchema, (await context.params).personId),
      parsePeopleInput(personMutationRequest, await readPeopleBody(request)),
      requestId,
      after,
    ),
  );
}

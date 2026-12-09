import { createEditorialHandler } from "@/lib/editorial-handler";
import { editorialDrafts } from "@/lib/editorial-drafts";
export const runtime = "nodejs";
export const POST = createEditorialHandler(editorialDrafts);

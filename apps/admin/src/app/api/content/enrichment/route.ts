import { createAiEditorialHandler } from "@/lib/ai-editorial-handler";
import { editorialEnrichment } from "@/lib/ai-enrichment";
export const runtime = "nodejs";
export const POST = createAiEditorialHandler(editorialEnrichment);

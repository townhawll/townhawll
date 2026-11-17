import { taxonomyManagement } from "@/lib/taxonomy-management";
import { createTaxonomyHandler } from "@/lib/taxonomy-handler";
export const runtime = "nodejs";
export const GET = createTaxonomyHandler(taxonomyManagement);
export const POST = GET;

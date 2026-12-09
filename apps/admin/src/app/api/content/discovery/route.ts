import { catalogueDiscovery } from "@/lib/catalogue-discovery";
import { createDiscoveryHandler } from "@/lib/discovery-handler";

export const runtime = "nodejs";
export const POST = createDiscoveryHandler(catalogueDiscovery);

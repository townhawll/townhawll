import { PERMISSION } from "@townhawll/auth/permissions";
import type { Metadata } from "next";
import { requireCurrentPermission } from "@/lib/current-staff";
import { ContentImport } from "@/components/content-import/content-import";
import { SavedDrafts } from "@/components/editorial/saved-drafts";
import { editorialDrafts } from "@/lib/editorial-drafts";
import { headers } from "next/headers";
import { getOrCreateRequestId } from "@townhawll/observability/context";

export const metadata: Metadata = { title: "Import Content | TownHawll Admin" };

export default async function ImportContentPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; id?: string }>;
}) {
  await requireCurrentPermission(PERMISSION.CONTENT_CREATE, "/content/new");
  const { type, id } = await searchParams;
  const initialGameId =
    type === "GAME" && id && /^[1-9]\d{0,19}$/.test(id) ? id : undefined;
  const drafts = await editorialDrafts.list(
    getOrCreateRequestId(await headers()),
  );
  return (
    <ContentImport initialGameId={initialGameId}>
      <SavedDrafts drafts={drafts} />
    </ContentImport>
  );
}

import { taxonomyManagement } from "@/lib/taxonomy-management";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { PERMISSION } from "@townhawll/auth/permissions";
import { EditorialDraftError } from "@townhawll/content/editorial-contracts";
import { getOrCreateRequestId } from "@townhawll/observability/context";
import { requireCurrentPermission } from "@/lib/current-staff";
import { editorialDrafts } from "@/lib/editorial-drafts";
import { EditorialWizard } from "@/components/editorial/editorial-wizard";
import { deletedTitleCatalogueHref } from "@/lib/catalogue-links";

export const metadata = { title: "Editorial Review | TownHawll Admin" };
export default async function EditorialDraftPage({
  params,
}: Readonly<{ params: Promise<{ draftId: string }> }>) {
  const { draftId } = await params;
  const staff = await requireCurrentPermission(
    PERMISSION.CONTENT_CREATE,
    `/content/drafts/${draftId}`,
  );
  const draft = await editorialDrafts
    .get(draftId, getOrCreateRequestId(await headers()))
    .catch((error: unknown) => {
      if (
        error instanceof EditorialDraftError &&
        (error.code === "NOT_FOUND" || error.code === "INVALID_INPUT")
      )
        notFound();
      throw error;
    });
  if (draft.importedTitle?.deleted)
    redirect(deletedTitleCatalogueHref(draft.importedTitle.title));
  const watchProviderOptions = await editorialDrafts.watchProviders(
    getOrCreateRequestId(await headers()),
  );
  return (
    <EditorialWizard
      canPublish={staff.permissions.has(PERMISSION.CONTENT_PUBLISH)}
      initialTaxonomy={await taxonomyManagement.vocabulary()}
      initial={draft}
      watchProviderOptions={watchProviderOptions}
    />
  );
}

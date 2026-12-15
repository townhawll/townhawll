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
import { GameImportEditor } from "@/components/game-content/game-import-editor";
import { gameChildHref } from "@/components/game-content/game-content-client";

export const metadata = { title: "Editorial Review | TownHawll Admin" };
export default async function EditorialDraftPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ draftId: string }>;
  searchParams: Promise<{ classify?: string }>;
}>) {
  const { draftId } = await params;
  const staff = await requireCurrentPermission(
    PERMISSION.CONTENT_CREATE,
    `/content/drafts/${draftId}`,
  );
  const requestId = getOrCreateRequestId(await headers());
  const { classify } = await searchParams;
  const plan = await editorialDrafts
    .gameImportPlan(draftId, requestId)
    .catch((error: unknown) => {
      if (error instanceof EditorialDraftError && error.code === "NOT_FOUND")
        return null;
      throw error;
    });
  if (plan?.result)
    redirect(gameChildHref(plan.result.parentTitleId, plan.result));
  if (
    plan &&
    !plan.importedTitleId &&
    plan.status !== "DISCARDED" &&
    (classify === "1" || plan.destination !== "TITLE" || !plan.canonicalReady)
  )
    return (
      <GameImportEditor
        plan={plan}
        canOverride={staff.permissions.has(PERMISSION.CONTENT_OVERRIDE)}
        backHref={
          classify === "1" ? `/content/drafts/${draftId}` : "/content/new"
        }
      />
    );
  const draft = await editorialDrafts
    .get(draftId, requestId)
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
      canOverride={staff.permissions.has(PERMISSION.CONTENT_OVERRIDE)}
      classificationHref={
        plan &&
        !draft.importedTitle &&
        !plan.importedTitleId &&
        plan.status !== "DISCARDED"
          ? `/content/drafts/${draftId}?classify=1`
          : undefined
      }
      initialTaxonomy={await taxonomyManagement.vocabulary()}
      initial={draft}
      watchProviderOptions={watchProviderOptions}
    />
  );
}

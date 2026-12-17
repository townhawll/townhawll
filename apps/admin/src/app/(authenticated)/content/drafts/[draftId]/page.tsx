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
  const [requestHeaders, { classify }] = await Promise.all([
    headers(),
    searchParams,
  ]);
  const requestId = getOrCreateRequestId(requestHeaders);
  const { draft, plan } = await editorialDrafts
    .draftPage(draftId, classify === "1", requestId)
    .catch((error: unknown) => {
      if (error instanceof EditorialDraftError && error.code === "NOT_FOUND")
        notFound();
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
        forceClassify={classify === "1"}
        backHref={
          classify === "1" ? `/content/drafts/${draftId}` : "/content/new"
        }
      />
    );
  if (!draft) notFound();
  if (draft.importedTitle?.deleted)
    redirect(deletedTitleCatalogueHref(draft.importedTitle.title));
  const [watchProviderOptions, initialTaxonomy] = await Promise.all([
    editorialDrafts.watchProviders(requestId),
    taxonomyManagement.vocabulary(),
  ]);
  return (
    <EditorialWizard
      canPublish={staff.permissions.has(PERMISSION.CONTENT_PUBLISH)}
      canOverride={staff.permissions.has(PERMISSION.CONTENT_OVERRIDE)}
      gameImportPlan={plan ?? undefined}
      initialTaxonomy={initialTaxonomy}
      initial={draft}
      watchProviderOptions={watchProviderOptions}
    />
  );
}

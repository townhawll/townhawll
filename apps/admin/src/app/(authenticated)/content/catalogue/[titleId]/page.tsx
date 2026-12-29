import { notFound } from "next/navigation";
import { PERMISSION } from "@townhawll/auth/permissions";
import { catalogueTitleId } from "@townhawll/content/catalogue-edit-contracts";
import { CatalogueEditError } from "@townhawll/content/catalogue-editor";
import { catalogueAdmin } from "@townhawll/content/catalogue-admin";
import { loadAppEnvironment } from "@townhawll/config/server-env";
import { requireCurrentPermission } from "@/lib/current-staff";
import { CanonicalCatalogueEditor } from "@/components/catalogue/catalogue-editor";
import { taxonomyManagement } from "@/lib/taxonomy-management";
import { gameChildReferenceSchema } from "@townhawll/content/game-child-contracts";

export const metadata = { title: "Catalogue title | TownHawll Admin" };

export default async function CatalogueTitlePage({
  params,
  searchParams,
}: {
  params: Promise<{ titleId: string }>;
  searchParams: Promise<{
    section?: string;
    destination?: string;
    child?: string;
  }>;
}) {
  const { titleId } = await params;
  const staff = await requireCurrentPermission(
    PERMISSION.CONTENT_READ,
    "/content/catalogue",
  );
  if (!catalogueTitleId.safeParse(titleId).success) notFound();
  const title = await catalogueAdmin
    .read(staff, titleId)
    .catch((error: unknown) => {
      if (error instanceof CatalogueEditError && error.code === "NOT_FOUND")
        notFound();
      throw error;
    });
  const { APP_URL } = loadAppEnvironment();
  const query = await searchParams;
  const child = gameChildReferenceSchema.safeParse({
    id: query.child,
    destination: query.destination,
  });
  return (
    <CanonicalCatalogueEditor
      key={`${title.id}:${child.success ? child.data.id : ""}`}
      initial={title}
      taxonomy={(await taxonomyManagement.vocabulary()).terms}
      canEdit={staff.permissions.has(PERMISSION.CONTENT_UPDATE)}
      canCreateChildren={staff.permissions.has(PERMISSION.CONTENT_CREATE)}
      showGameContent={query.section === "game-content"}
      initialGameChild={child.success ? child.data : undefined}
      canEditBiography={staff.permissions.has(PERMISSION.CONTENT_OVERRIDE)}
      canReview={staff.permissions.has(PERMISSION.EDITORIAL_MANAGE)}
      canPublish={staff.permissions.has(PERMISSION.CONTENT_PUBLISH)}
      canDelete={staff.permissions.has(PERMISSION.CONTENT_DELETE)}
      canCleanupArtwork={staff.permissions.has(PERMISSION.MEDIA_CLEANUP)}
      publicUrl={
        new URL(`/title/${encodeURIComponent(title.slug)}`, APP_URL).href
      }
    />
  );
}

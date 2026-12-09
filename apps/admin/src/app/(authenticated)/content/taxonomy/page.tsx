import { PERMISSION, hasPermission } from "@townhawll/auth/permissions";
import { requireCurrentPermission } from "@/lib/current-staff";
import { taxonomyManagement } from "@/lib/taxonomy-management";
import { TaxonomyManager } from "@/components/taxonomy/taxonomy-manager";
export const metadata = { title: "Taxonomy Management | TownHawll Admin" };
export default async function TaxonomyPage() {
  const staff = await requireCurrentPermission(
    PERMISSION.TAXONOMY_READ,
    "/content/taxonomy",
  );
  const [initial, vocabulary] = await Promise.all([
    taxonomyManagement.list({}),
    taxonomyManagement.vocabulary(),
  ]);
  const capabilities = {
    create: hasPermission(staff.roles, PERMISSION.TAXONOMY_CREATE),
    update: hasPermission(staff.roles, PERMISSION.TAXONOMY_UPDATE),
    retire: hasPermission(staff.roles, PERMISSION.TAXONOMY_RETIRE),
    merge: hasPermission(staff.roles, PERMISSION.TAXONOMY_MERGE),
    audit: hasPermission(staff.roles, PERMISSION.AUDIT_READ),
  };
  return (
    <TaxonomyManager
      initial={initial}
      initialVocabulary={vocabulary}
      capabilities={capabilities}
    />
  );
}

import { PERMISSION } from "@townhawll/auth/permissions";
import { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireCurrentPermission } from "@/lib/current-staff";
import { editorialCollectionsPath, EditorialStatus } from "../shared";
import { EditorialCollectionEditor } from "./editor";

export default async function EditorialCollectionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const staff = await requireCurrentPermission(
    PERMISSION.EDITORIAL_MANAGE,
    editorialCollectionsPath,
  );
  const { id } = await params;
  if (!/^[a-z0-9_-]{1,128}$/i.test(id)) notFound();
  const collection = await editorialCollectionsAdmin.read(staff, id);
  if (!collection) notFound();
  return (
    <div className="max-w-3xl space-y-5">
      <Link
        className="text-sm text-foreground-muted hover:underline"
        href={editorialCollectionsPath}
      >
        Editorial collections
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{collection.name}</h1>
        <EditorialStatus
          published={Boolean(collection.publishedAt)}
          featured={collection.featured}
        />
      </header>
      <EditorialCollectionEditor collection={collection} />
    </div>
  );
}

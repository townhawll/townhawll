import { notFound } from "next/navigation";
import { PERMISSION } from "@townhawll/auth/permissions";
import { peopleAdmin, PeopleAdminError } from "@townhawll/content/people-admin";
import {
  personDetailQuery,
  personIdSchema,
} from "@townhawll/content/people-contracts";
import { requireCurrentPermission } from "@/lib/current-staff";
import { PersonEditor } from "@/components/people/person-editor";

export const metadata = { title: "Person Editor | TownHawll Admin" };

export default async function PersonDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ personId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { personId } = await params;
  const parsedId = personIdSchema.safeParse(personId);
  if (!parsedId.success) notFound();

  const staff = await requireCurrentPermission(
    PERMISSION.CONTENT_READ,
    `/content/people/${parsedId.data}`,
  );
  const rawSearch = await searchParams;
  const parsedQuery = personDetailQuery.safeParse({
    page: Array.isArray(rawSearch.page) ? rawSearch.page[0] : rawSearch.page,
    pageSize: Array.isArray(rawSearch.pageSize)
      ? rawSearch.pageSize[0]
      : rawSearch.pageSize,
  });
  const query = parsedQuery.success
    ? parsedQuery.data
    : personDetailQuery.parse({});

  let person;
  try {
    person = await peopleAdmin.read(staff, parsedId.data, query);
  } catch (error) {
    if (error instanceof PeopleAdminError && error.code === "NOT_FOUND") {
      notFound();
    }
    throw error;
  }

  const canEdit =
    staff.permissions.has(PERMISSION.CONTENT_UPDATE) &&
    staff.permissions.has(PERMISSION.CONTENT_OVERRIDE);
  const canDelete = staff.permissions.has(PERMISSION.CONTENT_DELETE);

  return (
    <PersonEditor initial={person} canEdit={canEdit} canDelete={canDelete} />
  );
}

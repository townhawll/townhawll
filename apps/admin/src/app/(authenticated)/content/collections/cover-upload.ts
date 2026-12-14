import { changeManagedCover } from "@/lib/change-managed-cover";

export function changeEditorialCover(
  collectionId: string,
  image?: File,
  cancel = false,
) {
  return changeManagedCover(
    `/api/editorial-collections/${encodeURIComponent(collectionId)}/cover${cancel ? "?cancel=1" : ""}`,
    image,
  );
}

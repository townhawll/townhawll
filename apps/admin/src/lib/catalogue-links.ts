export function deletedTitleCatalogueHref(title: string) {
  return `/content/catalogue?${new URLSearchParams({
    visibility: "deleted",
    q: title.slice(0, 150),
  })}`;
}

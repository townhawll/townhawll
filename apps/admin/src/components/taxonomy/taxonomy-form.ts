export function taxonomyFormError(paths: readonly (readonly PropertyKey[])[]) {
  const labels: Record<string, string> = {
    slug: "Use a stable slug with lowercase letters, numbers and single hyphens.",
    "fields.name": "Enter a display name of 2–100 characters.",
    "fields.definition": "Keep the definition within 4,000 characters.",
    "fields.mediaTypes": "Choose at least one applicable content type.",
    "fields.group": "Choose a keyword group.",
    "fields.aliases": "Check aliases: up to 20 unique entries, one per line.",
    reason: "Add a reason of at least 10 characters.",
    confirmed: "Confirm the impact before continuing.",
    destinationId: "Choose a destination taxonomy.",
    impactVersion: "Preview the current merge before confirming.",
    destinationRevision: "Preview the current merge before confirming.",
    revision: "Reload the current record before continuing.",
  };
  return [
    ...new Set(
      paths.map(
        (path) =>
          labels[path.slice(0, 2).map(String).join(".")] ??
          labels[String(path[0])] ??
          "Check the form fields.",
      ),
    ),
  ]
    .slice(0, 3)
    .join(" ");
}

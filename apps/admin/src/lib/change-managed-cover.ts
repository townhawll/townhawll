export async function changeManagedCover(path: string, image?: File) {
  try {
    const response = await fetch(path, {
      method: image ? "POST" : "DELETE",
      mode: "same-origin",
      headers: { "x-editorial-cover": "1" },
      ...(image && { body: image }),
    });
    if (response.ok && !response.redirected) return null;
    const data: unknown = await response.json().catch(() => null);
    if (
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof data.error === "string"
    )
      return data.error;
  } catch {
    // Let the editor retry the cover independently.
  }
  return "Unable to change the cover. Try again.";
}

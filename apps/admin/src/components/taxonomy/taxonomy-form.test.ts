import { describe, it, expect } from "vitest";
import { taxonomyFormError } from "./taxonomy-form";
describe("taxonomy form guidance", () => {
  it("describes invalid fields without exposing schema paths or patterns", () => {
    const message = taxonomyFormError([
      ["fields", "name"],
      ["fields", "mediaTypes"],
      ["reason"],
    ]);
    expect(message).toContain("display name");
    expect(message).toContain("applicable content type");
    expect(message).toContain("reason");
    expect(message).not.toContain("fields.name");
  });
  it("deduplicates alias and merge guidance", () => {
    expect(
      taxonomyFormError([
        ["fields", "aliases", 0],
        ["fields", "aliases", 1],
      ]),
    ).toBe("Check aliases: up to 20 unique entries, one per line.");
  });
});

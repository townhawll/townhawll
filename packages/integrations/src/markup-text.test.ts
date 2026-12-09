import { describe, expect, it } from "vitest";
import { extractMarkupText } from "./markup-text.ts";

describe("extractMarkupText", () => {
  it("extracts text and skips script and style bodies", () => {
    const source =
      '<p>First &amp; <em>second</em></p><script>Hidden</script data-note="ignored"><style>Also hidden</style><div>Third</div>';
    expect(extractMarkupText(source).replace(/\s+/g, " ").trim()).toBe(
      "First &amp; second Third",
    );
    expect(
      extractMarkupText(source, true)
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean),
    ).toEqual(["First &amp;  second", "Third"]);
  });

  it("preserves plain text with comparison signs", () => {
    expect(extractMarkupText("The values are 1 < 2 and 3 > 2.")).toBe(
      "The values are 1 < 2 and 3 > 2.",
    );
  });
});

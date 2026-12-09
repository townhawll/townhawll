import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Select } from "@townhawll/ui";
import { FilterSelect } from "../filter-select";
import { SelectField } from "./fields";

describe("custom admin dropdowns", () => {
  it.each([
    [undefined, "All types", ""],
    ["MOVIE", "Movies", "MOVIE"],
  ])(
    "renders catalogue filter %s with its GET form value",
    (defaultValue, label, value) => {
      const html = renderToStaticMarkup(
        <form>
          <FilterSelect
            label="Type"
            name="type"
            defaultValue={defaultValue}
            options={[
              { value: "", label: "All types" },
              { value: "MOVIE", label: "Movies" },
            ]}
          />
        </form>,
      );
      expect(html).toContain('role="combobox"');
      expect(html).toContain(`>${label}</span>`);
      expect(html).toMatch(
        new RegExp(`<input(?=[^>]*name="type")(?=[^>]*value="${value}")[^>]*>`),
      );
    },
  );
  it("renders a labelled combobox with the selected label before hydration", () => {
    const html = renderToStaticMarkup(
      <SelectField
        label="Access type"
        value="SUBSCRIPTION"
        options={["SUBSCRIPTION", "RENT", "BUY"] as const}
        onChange={vi.fn()}
      />,
    );
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('type="button"');
    expect(html).toContain(">Subscription</span>");
    const labelId = html.match(/<label[^>]*for="([^"]+)"/)?.[1];
    expect(labelId).toBeTruthy();
    expect(html).toContain(`id="${labelId}"`);
  });

  it("retains empty choices for clearing optional values without selecting the first real item", () => {
    const onChange = vi.fn();
    const html = renderToStaticMarkup(
      <SelectField
        label="Original audio language"
        value=""
        options={["", "en", "hi"] as const}
        optionLabel={(value) =>
          value ? (value === "en" ? "English" : "Hindi") : "Not selected"
        }
        onChange={onChange}
      />,
    );
    expect(html).toContain(">Not selected</span>");
    expect(html).not.toContain(">English</span>");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("forwards disabled, required, invalid and help semantics", () => {
    const html = renderToStaticMarkup(
      <Select
        aria-label="Age rating"
        aria-invalid
        aria-describedby="rating-help"
        disabled
        required
        value="13+"
        options={[{ value: "13+", label: "13+" }]}
        onValueChange={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Age rating"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="rating-help"');
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain(">13+</span>");
  });
});

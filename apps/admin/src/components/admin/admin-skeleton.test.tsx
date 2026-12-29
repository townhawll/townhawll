// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ContentImportLoading from "@/app/(authenticated)/content/new/loading";
import ReportLoading from "@/app/(authenticated)/moderation/reports/[reportId]/loading";
import OperationsLoading from "@/app/(authenticated)/operations/jobs/loading";
import StaffLoading from "@/app/(authenticated)/system/staff/loading";

describe("admin route loading boundaries", () => {
  it.each([
    [ContentImportLoading, "Loading content import"],
    [ReportLoading, "Loading report details"],
    [OperationsLoading, "Loading catalogue operations"],
    [StaffLoading, "Loading staff and user management"],
  ] as const)(
    "%s announces loading and keeps placeholders inert",
    (Loading, label) => {
      const container = document.createElement("div");
      container.innerHTML = renderToStaticMarkup(<Loading />);
      const statuses = container.querySelectorAll('[role="status"]');
      expect(statuses).toHaveLength(1);
      expect(statuses[0]?.querySelector(".sr-only")?.textContent).toBe(label);
      expect(
        statuses[0]?.querySelector('[aria-hidden="true"]')?.children.length,
      ).toBeGreaterThan(1);
      expect(
        container.querySelector("a,button,input,select,textarea,[tabindex]"),
      ).toBeNull();
    },
  );
});

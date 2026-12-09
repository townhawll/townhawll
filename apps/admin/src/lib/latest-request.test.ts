import { describe, expect, it } from "vitest";
import { createLatestRequest } from "./latest-request";

describe("latest discovery request", () => {
  it("aborts prior work and ignores an out-of-order completion", async () => {
    const lane = createLatestRequest();
    let complete!: () => void;
    let displayed = "";
    const old = lane.start();
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    }).then(() => {
      if (old.isCurrent()) displayed = "old";
    });
    const latest = lane.start();
    expect(old.signal.aborted).toBe(true);
    if (latest.isCurrent()) displayed = "latest";
    complete();
    await pending;
    expect(displayed).toBe("latest");
  });
  it("invalidates pending work on selection change/unmount and keeps lanes independent", () => {
    const search = createLatestRequest(),
      preview = createLatestRequest();
    const a = search.start(),
      b = preview.start();
    preview.cancel();
    expect(b.isCurrent()).toBe(false);
    expect(b.signal.aborted).toBe(true);
    expect(a.isCurrent()).toBe(true);
    search.cancel();
    expect(a.isCurrent()).toBe(false);
  });
});

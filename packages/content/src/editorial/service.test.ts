import { describe, expect, it, vi } from "vitest";
import { createEditorialService } from "./service.ts";
import { handoff } from "./fixtures.ts";
import { staffFixture } from "../fixtures.ts";

describe("editorial server authorization", () => {
  it("rechecks editorial permission for every operation before database or rate-limit work", async () => {
    const requireStaff = vi.fn(() =>
      Promise.resolve(staffFixture("technical", ["TECHNICAL_ADMIN"])),
    );
    const rateLimit = vi.fn(() =>
      Promise.resolve({
        allowed: true,
        remaining: 1,
        retryAfterSeconds: 0,
      }),
    );
    const service = createEditorialService({ requireStaff, rateLimit });
    const source = handoff();
    for (const operation of [
      () => service.person({}, "request"),
      () => service.biographies({}, "request"),
      () => service.biography({}, "request"),
      () => service.list("request"),
      () => service.watchProviders("request"),
      () => service.get("not-a-draft", "request"),
      () => service.active(source.candidate.title.identity, "request"),
      () => service.create(source, "request"),
      () => service.save({}, "request"),
      () => service.discard({}, "request"),
      () => service.review({}, "request"),
      () => service.accepted("not-a-draft", 0, "request"),
    ])
      await expect(operation()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(requireStaff).toHaveBeenCalledTimes(12);
    expect(rateLimit).not.toHaveBeenCalled();
  });
});

import { expect, it, vi } from "vitest";
import { POST } from "./route";

const { media, mutate, staffState } = vi.hoisted(() => ({
  media: vi.fn((_staff: unknown, _titleId: string, _input: unknown) =>
    Promise.resolve({}),
  ),
  mutate: vi.fn(() => Promise.resolve({ publicationStatus: "PUBLISHED" })),
  staffState: vi.fn(),
}));
vi.mock("@townhawll/content/catalogue-admin", () => ({
  catalogueAdmin: { media, mutate },
}));
vi.mock("@/lib/current-staff", () => ({ getCurrentStaffState: staffState }));

it("allows an exact loopback authority and rejects a mismatched origin before calling the mutation", async () => {
  staffState.mockResolvedValue({
    status: "authorized",
    staff: { userId: "staff" },
  });
  const context = { params: Promise.resolve({ titleId: "test-title" }) };
  const request = (origin: string) =>
    new Request("http://localhost:3001/api/content/catalogue/test-title", {
      method: "POST",
      headers: {
        origin,
        host: "127.0.0.1:3001",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "publish",
        revision: "2026-12-08T00:00:00.000Z",
        confirmed: true,
      }),
    });
  for (const origin of [
    "https://127.0.0.1:3001",
    "http://127.0.0.1:3002",
    "http://other.example",
  ]) {
    expect((await POST(request(origin), context)).status).toBe(403);
  }
  expect(mutate).not.toHaveBeenCalled();
  const forged = new Request(
    "https://admin.example/api/content/catalogue/test-title",
    {
      method: "POST",
      headers: {
        origin: "https://other.example",
        host: "other.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "publish",
        revision: "2026-12-08T00:00:00.000Z",
        confirmed: true,
      }),
    },
  );
  expect((await POST(forged, context)).status).toBe(403);
  expect((await POST(request("http://127.0.0.1:3001"), context)).status).toBe(
    200,
  );
  expect(mutate).toHaveBeenCalledTimes(1);
});

it("accepts mapped artwork selection and rejects an injected provider URL", async () => {
  staffState.mockResolvedValue({
    status: "authorized",
    staff: { userId: "staff" },
  });
  const context = { params: Promise.resolve({ titleId: "test-title" }) };
  const request = (body: object) =>
    new Request("http://localhost:3001/api/content/catalogue/test-title", {
      method: "POST",
      headers: {
        origin: "http://localhost:3001",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const slot = { purpose: "POSTER", assetId: null, seasonId: "test-season" };
  const discovery = { ...slot, action: "discoverArtwork" };
  const selection = {
    ...slot,
    action: "selectProviderArtwork",
    key: "verified-candidate",
    revision: null,
    selectionId: null,
  };
  expect(
    (
      await POST(
        request({
          ...selection,
          url: "https://image.tmdb.org/t/p/original/forged.jpg",
        }),
        context,
      )
    ).status,
  ).toBe(400);
  expect(media).not.toHaveBeenCalled();
  expect((await POST(request(discovery), context)).status).toBe(200);
  expect((await POST(request(selection), context)).status).toBe(200);
  expect(media.mock.calls.map((call) => call[2])).toEqual([
    discovery,
    selection,
  ]);
});

it("requires explicit confirmation before permanent artwork cleanup", async () => {
  media.mockClear();
  staffState.mockResolvedValue({
    status: "authorized",
    staff: { userId: "staff" },
  });
  const context = { params: Promise.resolve({ titleId: "test-title" }) };
  const input = {
    action: "cleanupArtwork",
    assetId: "poster",
    versionId: "retired",
  };
  const request = (body: object) =>
    new Request("http://localhost:3001/api/content/catalogue/test-title", {
      method: "POST",
      headers: {
        origin: "http://localhost:3001",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  expect((await POST(request(input), context)).status).toBe(400);
  expect(
    (await POST(request({ ...input, confirmed: false }), context)).status,
  ).toBe(400);
  expect(media).not.toHaveBeenCalled();
  expect(
    (await POST(request({ ...input, confirmed: true }), context)).status,
  ).toBe(200);
  expect(media.mock.calls[0]?.[2]).toEqual({ ...input, confirmed: true });
});

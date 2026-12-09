import { expect, it } from "vitest";
import { isSameAdminOrigin } from "./request-origin";

it.each([
  ["http://127.0.0.1:3101", "127.0.0.1:3101", "http://localhost:3101", true],
  ["http://localhost:3101", "127.0.0.1:3101", "http://localhost:3101", false],
  ["http://127.0.0.1:3100", "127.0.0.1:3101", "http://localhost:3101", false],
  ["https://127.0.0.1:3101", "127.0.0.1:3101", "http://localhost:3101", false],
  [
    "http://127.0.0.1:3101",
    "127.0.0.1:3101",
    "https://admin.example.test",
    false,
  ],
  [
    "https://other.example.test",
    "other.example.test",
    "https://admin.example.test",
    false,
  ],
  [
    "https://admin.example.test",
    "admin.example.test",
    "https://admin.example.test",
    true,
  ],
  [null, "admin.example.test", "https://admin.example.test", false],
] as const)(
  "validates origin %s for authority %s at %s",
  (origin, host, url, expected) => {
    const request = new Request(url, {
      headers: { host, ...(origin && { origin }) },
    });
    expect(isSameAdminOrigin(request)).toBe(expected);
  },
);

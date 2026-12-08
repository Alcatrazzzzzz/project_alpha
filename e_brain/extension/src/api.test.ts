import { describe, expect, it } from "vitest";

import { normalizeBaseUrl } from "./api";

describe("normalizeBaseUrl", () => {
  it("accepts only the two supported origins", () => {
    expect(normalizeBaseUrl("http://127.0.0.1:8081/")).toBe(
      "http://127.0.0.1:8081",
    );
    expect(normalizeBaseUrl("http://localhost:8081")).toBe(
      "http://localhost:8081",
    );
    expect(normalizeBaseUrl("http://localhost:9000")).toBeNull();
    expect(normalizeBaseUrl("https://example.com")).toBeNull();
    expect(normalizeBaseUrl("")).toBeNull();
  });
});

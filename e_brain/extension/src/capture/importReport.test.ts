import { describe, expect, it } from "vitest";

import { formatImportReport } from "./importReport";
import type { ImportItemResult } from "../types";

describe("formatImportReport", () => {
  it("reports a clean count when everything imported", () => {
    const results: ImportItemResult[] = [
      { url: "https://a.com/1.png", status: "imported" },
      { url: "https://a.com/2.png", status: "imported" },
    ];

    expect(formatImportReport(results)).toBe("files: 2 imported");
  });

  it("lists each failed file with its reason", () => {
    const results: ImportItemResult[] = [
      { url: "https://a.com/1.png", status: "imported" },
      { url: "https://a.com/2.pdf", status: "failed", error: "too large" },
    ];

    const report = formatImportReport(results);

    expect(report).toContain("1 imported");
    expect(report).toContain("1 failed");
    expect(report).toContain("https://a.com/2.pdf");
    expect(report).toContain("too large");
  });
});

import type { ImportItemResult } from "../types";

export function formatImportReport(results: ImportItemResult[]): string {
  const imported = results.filter((item) => item.status === "imported").length;
  const failed = results.filter((item) => item.status === "failed");

  const base = `files: ${imported} imported`;
  if (failed.length === 0) {
    return base;
  }

  const details = failed
    .map((item) => `${item.url}${item.error ? ` (${item.error})` : ""}`)
    .join("; ");

  return `${base}, ${failed.length} failed: ${details}`;
}

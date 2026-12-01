import type { z } from "zod";

import type { ReportData } from "../../src/report/schema";
import type {
  directionSchema,
  gradeFilterSchema,
  sortKeySchema,
} from "../schemas/events";

export type ReportFile = ReportData["files"][number];
export type SortKey = z.infer<typeof sortKeySchema>;
export type Direction = z.infer<typeof directionSchema>;
export type FileFilters = {
  text: string;
  grade: z.infer<typeof gradeFilterSchema>;
  code: string | null;
  key: SortKey;
  direction: Direction;
};

export const PAGE_SIZE = 48;

export function negativeFindings(file: ReportFile) {
  return file.reasons.filter(({ impact }) => impact === "negative");
}

export function filterFiles(files: ReportFile[], filters: FileFilters) {
  const query = filters.text.trim().toLowerCase();
  return files.filter(
    (file) =>
      (filters.grade === "all" || file.grade === filters.grade) &&
      (!filters.code ||
        negativeFindings(file).some(({ code }) => code === filters.code)) &&
      (!query || file.testFile.toLowerCase().includes(query))
  );
}

const value = {
  path: ({ testFile }: ReportFile) => testFile,
  score: ({ overall }: ReportFile) => overall,
  grade: ({ grade }: ReportFile) => grade,
  findings: (file: ReportFile) => negativeFindings(file).length,
  points: ({ points }: ReportFile) => points,
  churn: ({ churn90d }: ReportFile) => churn90d,
};

export function sortFiles(
  files: ReportFile[],
  { key, direction }: FileFilters
) {
  return [...files].sort((left, right) => {
    const a = value[key](left);
    const b = value[key](right);
    if (a === undefined)
      return b === undefined ? left.testFile.localeCompare(right.testFile) : 1;
    if (b === undefined) return -1;
    const comparison =
      typeof a === "string" && typeof b === "string"
        ? a.localeCompare(b)
        : Number(a) - Number(b);
    return (
      comparison * (direction === "asc" ? 1 : -1) ||
      left.testFile.localeCompare(right.testFile)
    );
  });
}

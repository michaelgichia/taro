import { validateReportData } from "../../src/report/schema";

const file = {
  fileId: "000000000001",
  testFile: "src/Greeting.test.tsx",
  folder: "src",
  overall: 80,
  grade: "B",
  delta: null,
  baseline: null,
  requiresReview: false,
  dimensions: { queries: 80, assertions: 80, structure: 80, boundaries: 80 },
  reasons: [
    {
      code: "fire-event-usage",
      dimension: "queries",
      weight: 30,
      points: 7.5,
      impact: "negative",
      message: "Uses fireEvent",
      affected: 1,
      total: 2,
      unit: "interactions",
      lines: [5],
    },
  ],
  lastGradedAt: "2026-01-01",
  points: 7.5,
  history: [],
};

export const report = validateReportData({
  meta: {
    packageName: "sample",
    taroVersion: "2.0.0",
    rubricVersion: 3,
    hasGit: false,
  },
  summary: {
    gradedCount: 2,
    rtlTestCount: 2,
    cleanCount: 1,
    mean: 90,
    median: 90,
    gradeCounts: { A: 1, B: 1, C: 0, D: 0, F: 0 },
  },
  rules: [],
  ruleEffects: [],
  runs: [],
  patterns: [
    {
      code: "fire-event-usage",
      title: "Uses fireEvent",
      fix: "Use user-event",
      files: 1,
      points: 7.5,
      ruleBlock: "### Uses fireEvent",
    },
    {
      code: "test-id-queries",
      title: "Uses test IDs",
      fix: "Use roles",
      files: 2,
      points: 5,
    },
  ],
  files: [
    file,
    {
      ...file,
      fileId: "000000000002",
      testFile: "src/Form.test.tsx",
      grade: "A",
      overall: 100,
      reasons: [],
      points: 0,
    },
  ],
  ungraded: [],
});

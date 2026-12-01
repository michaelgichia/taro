import { z } from "zod";

const count = z.number().int().nonnegative();
const score = z.number().min(0).max(100);
const points = z.number().finite().nonnegative();
const rubricVersion = z.number().int().positive();
const fileId = z.string().regex(/^[a-f0-9]{12}$/u);
const relativePath = z
  .string()
  .refine(
    (value) =>
      value === "." ||
      (!/^(?:\/|[A-Za-z]:)/u.test(value) &&
        !value.includes("\\") &&
        value
          .split("/")
          .every((part) => part && part !== "." && part !== "..")),
    "Expected a POSIX package-relative path."
  );
const testPath = z.object({ testFile: relativePath, folder: relativePath });
export const reportGradeSchema = z.enum(["A", "B", "C", "D", "F"]);
const dimensions = z.object({
  queries: score,
  assertions: score,
  structure: score,
  boundaries: score,
});
const historyPoint = z.object({
  createdAt: z.string(),
  overall: score,
  rubricVersion,
});
const reportReason = z.object({
  code: z.string(),
  dimension: dimensions.keyof(),
  weight: points,
  points,
  impact: z.enum(["positive", "negative", "neutral"]),
  severity: z.enum(["info", "advisory", "blocker"]).optional(),
  message: z.string(),
  affected: count.optional(),
  total: count.optional(),
  unit: z
    .enum([
      "interactions",
      "queries",
      "assertions",
      "blocks",
      "payload-assertions",
    ])
    .optional(),
  lines: z.array(z.number().int().positive()).max(20).optional(),
});
const reportFile = testPath.extend({
  fileId,
  overall: score,
  grade: reportGradeSchema,
  gradeCappedBy: z.string().optional(),
  delta: z.number().nullable(),
  baseline: score.nullable(),
  requiresReview: z.boolean(),
  dimensions,
  reasons: z.array(reportReason),
  lastGradedAt: z.string(),
  points,
  churn90d: count.optional(),
  history: z.array(historyPoint),
});
const ruleCohort = z.object({
  files: count,
  affected: count,
  share: z.number().min(0).max(1).nullable(),
});
const ruleEffect = z.object({
  code: z.string(),
  at: z.string().datetime(),
  before: ruleCohort,
  since: ruleCohort,
  verdict: z.enum(["too-early", "working", "not-working"]),
  excludedWithoutCreationDate: count,
});
const coverage = z.object({ coveredLines: count, coverable: count });
const run = z.object({
  runId: z.string().uuid(),
  createdAt: z.string().datetime(),
  rubricVersion,
  mean: score.nullable(),
  files: count,
  coverage: coverage.optional(),
});
const pattern = z.object({
  code: z.string(),
  title: z.string(),
  fix: z.string().nullable(),
  example: z.object({ bad: z.string(), good: z.string() }).optional(),
  files: count,
  points,
  ruleBlock: z.string().optional(),
});

export const reportDataSchema = z.object({
  ruleEffects: z.array(ruleEffect),
  meta: z.object({
    packageName: z.string().nullable(),
    taroVersion: z.string(),
    rubricVersion,
    hasGit: z.boolean(),
  }),
  summary: z.object({
    gradedCount: count,
    rtlTestCount: count,
    cleanCount: count,
    mean: score.nullable(),
    median: score.nullable(),
    gradeCounts: z.object({ A: count, B: count, C: count, D: count, F: count }),
    sourceLines: count.optional(),
    testLines: count.optional(),
    sourceFiles: count.optional(),
    sourceFilesWithoutTest: count.optional(),
    coverage: coverage.optional(),
  }),
  runs: z.array(run),
  baselineCoverage: coverage
    .extend({ createdAt: z.string().datetime() })
    .optional(),
  patterns: z.array(pattern),
  files: z.array(reportFile),
  ungraded: z.array(testPath),
});

export type ReportData = z.infer<typeof reportDataSchema>;

export function validateReportData(value: unknown): ReportData {
  const result = reportDataSchema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new Error(
    `Invalid data.json field "${issue?.path.join(".") || "(root)"}": ${issue?.message ?? "invalid report data"}`
  );
}

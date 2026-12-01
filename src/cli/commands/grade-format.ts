import type {
  GradeBatchResult,
  GradedFile,
} from "#cli/commands/grade-batch.ts";
import { topNegativeIssues } from "#cli/commands/grade-gates.ts";
import type { GradeOptions } from "#cli/commands/public-grade.ts";
import { formatGradeLabel } from "#core/score-utils.ts";
import {
  gradeSnapshotRowSchema,
  packageRelativePathSchema,
  snapshotReasonSchema,
} from "#core/store/schemas.ts";

export const GRADE_COMMENT_MARKER = "<!-- taro-grade -->";
const MARKDOWN_ROW_LIMIT = 50;
const points = z.number().min(0).max(100);
const version = z.number().int().positive();

export const gradeFileSchema = gradeSnapshotRowSchema
  .pick({
    fileId: true,
    overall: true,
    grade: true,
    gradeCappedBy: true,
    requiresReview: true,
    dimensions: true,
    evidence: true,
  })
  .extend({
    testFile: packageRelativePathSchema,
    packagePath: packageRelativePathSchema,
    status: z.enum(["graded", "unchanged"]),
    previousOverall: points.nullable(),
    previousRubricVersion: version.nullable(),
    delta: z.number().nullable(),
    baseline: points.nullable(),
    reasons: z.array(
      snapshotReasonSchema.extend({ message: z.string() }).strict()
    ),
  })
  .strict();

export const gradeResultSchema = z
  .object({
    rubricVersion: version,
    taroVersion: z.string(),
    summary: z
      .object({
        graded: z.number().int().nonnegative(),
        unchanged: z.number().int().nonnegative(),
        improved: z.number().int().nonnegative(),
        regressed: z.number().int().nonnegative(),
        compared: z.number().int().nonnegative(),
        new: z.number().int().nonnegative(),
        gate: z.enum(["passed", "failed"]),
      })
      .strict(),
    files: z.array(gradeFileSchema),
    failures: z.array(
      z
        .object({
          testFile: packageRelativePathSchema,
          current: points,
          baseline: points.nullable(),
          delta: z.number().nullable(),
          belowMinimum: z.boolean(),
          regressedFromBaseline: z.boolean(),
          topIssues: z.array(z.string()).max(3),
        })
        .strict()
    ),
  })
  .strict();

function formatDelta(file: GradedFile, rubricVersion: number): string {
  const previous = file.previousRubricVersion;
  if (previous !== null && previous !== rubricVersion) {
    return `rubric changed (v${previous} to v${rubricVersion}), delta not comparable`;
  }
  if (file.delta === null) return "—";
  return file.delta > 0 ? `+${file.delta}` : String(file.delta);
}

function formatGradedCount(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"} graded`;
}

function cappedScore(file: GradedFile): string {
  return `${file.overall} ${formatGradeLabel(file.grade, file.gradeCappedBy)}`;
}

function markdownCell(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_[\]|]/gu, "\\$&")
    .replace(/\r?\n/gu, " ");
}

function formatMarkdown(result: GradeBatchResult): string {
  const { summary } = result;
  const comparison = `(${summary.compared} compared, ${summary.new} new)`;
  const failurePaths = new Set(result.failures.map(({ testFile }) => testFile));
  const files = [...result.files].sort(
    (left, right) =>
      Number(failurePaths.has(right.testFile)) -
      Number(failurePaths.has(left.testFile))
  );
  const shown = files.slice(0, MARKDOWN_ROW_LIMIT);
  const lines = [
    GRADE_COMMENT_MARKER,
    "## Taro: test quality",
    "",
    `**${formatGradedCount(summary.graded)}** · ${summary.unchanged} unchanged · ${summary.improved} improved · ${summary.regressed} regressed · gate: ${summary.gate.toUpperCase()} ${comparison}`,
    "",
    "| File | Score | Grade | Delta | Top issues |",
    "|---|---|---|---|---|",
    ...shown.map(
      (file) =>
        `| ${[
          file.testFile,
          String(file.overall),
          file.gradeCappedBy ? cappedScore(file) : file.grade,
          [
            formatDelta(file, result.rubricVersion),
            ...(summary.new && file.baseline === null
              ? ["new, no baseline"]
              : []),
          ].join(" · "),
          topNegativeIssues(file.reasons).join(" · "),
        ]
          .map(markdownCell)
          .join(" | ")} |`
    ),
  ];
  if (files.length > shown.length)
    lines.push("", `${files.length - shown.length} additional files omitted.`);
  return lines.join("\n") + "\n";
}

function formatText(result: GradeBatchResult): string {
  const { summary } = result;
  const groups = new Map<string, GradedFile[]>();
  for (const file of result.files) {
    const files = groups.get(file.packagePath) ?? [];
    files.push(file);
    groups.set(file.packagePath, files);
  }
  const lines: string[] = [];
  for (const [pkg, files] of groups) {
    if (groups.size > 1) lines.push(`Package ${pkg}`);
    for (const file of files) {
      const delta = formatDelta(file, result.rubricVersion);
      const detail = delta === "—" ? "" : ` · ${delta}`;
      const newFile =
        summary.new && file.baseline === null ? " · new, no baseline" : "";
      const score = file.gradeCappedBy
        ? cappedScore(file)
        : `${file.overall}/100 (${file.grade})`;
      lines.push(
        `${file.testFile}  ${score}  ${file.status}${detail}${newFile}`
      );
    }
  }
  for (const failure of result.failures) {
    const baseline =
      failure.baseline === null
        ? "no baseline"
        : `baseline ${failure.baseline}, delta ${failure.delta}`;
    lines.push(
      `FAIL ${failure.testFile} (current ${failure.current}, ${baseline})${failure.topIssues.length ? ` — ${failure.topIssues.join(" · ")}` : ""}`
    );
  }
  lines.push(
    `${formatGradedCount(summary.graded)}, ${summary.unchanged} unchanged, gate ${summary.gate.toUpperCase()} (${summary.compared} compared, ${summary.new} new)`
  );
  return lines.join("\n") + "\n";
}

export function formatGradeResult(
  result: GradeBatchResult,
  format: GradeOptions["format"]
): string {
  if (format === "json")
    return JSON.stringify(gradeResultSchema.parse(result), null, 2) + "\n";
  if (format === "markdown") return formatMarkdown(result);
  return formatText(result);
}
import { z } from "zod";

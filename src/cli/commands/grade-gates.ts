import type { GradedFile } from "#cli/commands/grade-batch.ts";
import { RUBRIC_VERSION } from "#core/rubric.ts";
import type { BaselineFile } from "#types/store.ts";

export type GradeGateFailure = {
  testFile: string;
  current: number;
  baseline: number | null;
  delta: number | null;
  belowMinimum: boolean;
  regressedFromBaseline: boolean;
  topIssues: string[];
};

export function assertCompatibleBaseline(
  baseline: BaselineFile | null,
  options: { ratchet: boolean; updateBaseline: boolean; force: boolean }
): void {
  if (options.ratchet && !baseline) {
    throw new Error(
      "Missing .taro/grades/baseline.json. Create it: taro grade --all --update-baseline"
    );
  }
  if (
    baseline &&
    baseline.rubricVersion !== RUBRIC_VERSION &&
    (options.ratchet || (options.updateBaseline && !options.force))
  ) {
    throw new Error(
      `Baseline was written with rubric v${baseline.rubricVersion}. Re-create it: taro grade --all --update-baseline --force`
    );
  }
}

export function evaluateGradeGate(
  file: GradedFile,
  options: { minScore: number | null; ratchet: boolean }
): GradeGateFailure | null {
  const belowMinimum =
    options.minScore !== null && file.overall < options.minScore;
  const delta = file.baseline === null ? null : file.overall - file.baseline;
  const regressedFromBaseline = options.ratchet && delta !== null && delta < 0;
  if (!belowMinimum && !regressedFromBaseline) return null;

  return {
    testFile: file.testFile,
    current: file.overall,
    baseline: file.baseline,
    delta,
    belowMinimum,
    regressedFromBaseline,
    topIssues: topNegativeIssues(file.reasons),
  };
}

export function topNegativeIssues(reasons: GradedFile["reasons"]): string[] {
  return reasons
    .filter((reason) => reason.impact === "negative")
    .sort(
      (left, right) =>
        Number(right.severity === "blocker") -
          Number(left.severity === "blocker") || right.weight - left.weight
    )
    .slice(0, 3)
    .map((reason) => reason.message);
}

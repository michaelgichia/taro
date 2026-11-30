import { gradeExistingTest } from "#core/existing-test-grader.ts";
import { combineRubricDimensions, scoreRubric } from "#core/rubric.ts";
import { toGrade } from "#core/score-utils.ts";
import { scoreGeneratedTest } from "#core/scorer.ts";
import type {
  GenerationScoreResult,
  ScoreGeneratedTestOptions,
  ScoreResult,
} from "#types/score.ts";

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

function hasBlockerSeverity<
  TReason extends { impact: string; severity?: string },
>(reasons: TReason[]): boolean {
  return reasons.some(
    (reason) => reason.impact === "negative" && reason.severity === "blocker"
  );
}

export function mergeScoreFamilies(params: {
  generation: GenerationScoreResult;
  grading: ReturnType<typeof gradeExistingTest>;
  evidence?: ScoreResult["evidence"];
}): ScoreResult {
  const { generation, grading, evidence = "code-only" } = params;
  const families = { generation, grading };
  const rubricDimensions = combineRubricDimensions({ families, overall: 0 });
  const overall = scoreRubric(rubricDimensions);
  const blockers = dedupe([
    ...params.generation.blockers,
    ...params.grading.blockers,
  ]);
  const requiresReview =
    params.generation.requiresReview ||
    params.grading.requiresReview ||
    hasBlockerSeverity(params.generation.reasons) ||
    hasBlockerSeverity(params.grading.reasons);

  return {
    overall,
    total: overall,
    grade: toGrade(overall),
    requiresReview,
    blockers,
    families,
    rubricDimensions,
    evidence,
    dimensions: params.generation.dimensions,
    signals: params.generation.signals,
    reasons: params.generation.reasons,
    markerCoverage: params.generation.markerCoverage,
    markerDiagnostics: params.generation.markerDiagnostics,
    markerQualityGate: params.generation.markerQualityGate,
  };
}

export function scoreTestQuality(
  code: string,
  input:
    | import("#types/recording.ts").QueryResult[]
    | ScoreGeneratedTestOptions = []
): ScoreResult {
  const generation = scoreGeneratedTest(code, input);
  const grading = gradeExistingTest(code);

  const queries = Array.isArray(input) ? input : (input.queryResults ?? []);
  return mergeScoreFamilies({
    generation,
    grading,
    evidence: queries.length ? "recording" : "code-only",
  });
}

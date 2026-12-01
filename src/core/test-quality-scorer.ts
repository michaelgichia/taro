import { gradeExistingTest } from "#core/existing-test-grader.ts";
import { requiresReview } from "#core/review-policy.ts";
import { scoreRubric, summarizeRubric } from "#core/rubric.ts";
import { toGrade } from "#core/score-utils.ts";
import { analyzeTestCode, scoreGeneratedTest } from "#core/scorer.ts";
import type {
  GenerationScoreResult,
  ScoreGeneratedTestOptions,
  ScoreResult,
} from "#types/score.ts";

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

export function mergeScoreFamilies(params: {
  generation: GenerationScoreResult;
  grading: ReturnType<typeof gradeExistingTest>;
  evidence?: ScoreResult["evidence"];
}): ScoreResult {
  const { generation, grading, evidence = "code-only" } = params;
  const families = { generation, grading };
  const { dimensions: rubricDimensions } = summarizeRubric({
    families,
    overall: 0,
  });
  const overall = scoreRubric(rubricDimensions);
  const blockers = dedupe([
    ...params.generation.blockers,
    ...params.grading.blockers,
  ]);
  return {
    overall,
    total: overall,
    grade: toGrade(overall),
    requiresReview: requiresReview({
      overall,
      reasons: [...generation.reasons, ...grading.reasons],
      repoContractIssueCount: generation.repoContractIssueCount,
      markerQualityGate: generation.markerQualityGate,
      markerDiagnostics: generation.markerDiagnostics,
    }),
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
  const analysis = analyzeTestCode(
    code,
    Array.isArray(input) ? undefined : input
  );
  const generation = scoreGeneratedTest(code, input, analysis);
  const grading = gradeExistingTest(code, analysis);

  const queries = Array.isArray(input) ? input : (input.queryResults ?? []);
  return mergeScoreFamilies({
    generation,
    grading,
    evidence: queries.length ? "recording" : "code-only",
  });
}

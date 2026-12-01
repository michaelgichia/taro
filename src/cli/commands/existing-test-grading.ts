import pc from "picocolors";

import { RUBRIC_VERSION } from "#core/rubric.ts";
import { formatGradeLabel } from "#core/score-utils.ts";
import type { ScoreResult } from "#types/score.ts";
import type { TaroState } from "#types/state.ts";

type ExistingTestHistoryRecord =
  | TaroState["gradedTests"][number]
  | TaroState["generatedTests"][number];

export interface ExistingTestSummaryInput {
  followUpComments: string[];
  matchedHistoryRecord: ExistingTestHistoryRecord | null;
  matchedHistorySource: "graded" | "generated" | null;
  previousRubricVersion?: number | null;
  scoreResult: ScoreResult;
  testFile: string;
}

export { isTestFilePath } from "#core/test-discovery.ts";

function formatHistorySource(source: "graded" | "generated" | null): string {
  if (source === "generated") {
    return "grade history";
  }

  if (source === "graded") {
    return "gradedTests fallback";
  }

  return "none";
}

function formatDelta(delta: number): string {
  return delta >= 0 ? `+${delta}` : `${delta}`;
}

export function buildSingleFileExistingTestSummaryLines(params: {
  mode: "grade" | "regrade";
  result: ExistingTestSummaryInput;
}): string[] {
  const verb = params.mode === "grade" ? "Grade" : "Regrade";
  const pastTenseVerb = params.mode === "grade" ? "Graded" : "Regraded";
  const { result } = params;
  const previous = result.matchedHistoryRecord?.quality;
  const previousScore = previous?.overall ?? null;
  const previousGrade = previous
    ? formatGradeLabel(
        previous.grade,
        "gradeCappedBy" in previous ? previous.gradeCappedBy : undefined
      )
    : null;
  const delta =
    previousScore === null ? null : result.scoreResult.overall - previousScore;
  const lines = [
    `${pc.dim("[taro]")} ${verb} single-file mode enabled`,
    `${pc.dim("[taro]")} ${pastTenseVerb} ${result.testFile}`,
  ];

  if (previousScore === null || previousGrade === null) {
    lines.push(`${pc.dim("[taro]")} Previous snapshot: none`);
  } else {
    lines.push(
      `${pc.dim("[taro]")} Previous snapshot (${formatHistorySource(result.matchedHistorySource)}): ${previousScore}/100 (${previousGrade})`
    );
  }

  lines.push(
    `${pc.dim("[taro]")} Score: ${result.scoreResult.overall}/100 (${formatGradeLabel(result.scoreResult.grade, result.scoreResult.gradeCappedBy)}) — ` +
      `generation ${result.scoreResult.families.generation.total}, ` +
      `grading ${result.scoreResult.families.grading.total}`
  );
  lines.push(
    `${pc.dim("[taro]")} Generation: ` +
      `query ${result.scoreResult.families.generation.dimensions.queryQuality}, ` +
      `assertions ${result.scoreResult.families.generation.dimensions.assertionSpecificity}, ` +
      `structure ${result.scoreResult.families.generation.dimensions.testStructure}, ` +
      `boundary ${result.scoreResult.families.generation.dimensions.boundaryIsolation}`
  );
  lines.push(
    `${pc.dim("[taro]")} Grading: ` +
      `robustness ${result.scoreResult.families.grading.dimensions.robustness}, ` +
      `readability ${result.scoreResult.families.grading.dimensions.readability}, ` +
      `assertionStrength ${result.scoreResult.families.grading.dimensions.assertionStrength}, ` +
      `mockFidelity ${result.scoreResult.families.grading.dimensions.mockFidelity}, ` +
      `maintainability ${result.scoreResult.families.grading.dimensions.maintainability}`
  );

  if (
    delta !== null &&
    result.previousRubricVersion != null &&
    result.previousRubricVersion !== RUBRIC_VERSION
  ) {
    lines.push(
      `${pc.dim("[taro]")} rubric changed (v${result.previousRubricVersion} to v${RUBRIC_VERSION}), delta not comparable`
    );
  } else if (delta !== null) {
    lines.push(`${pc.dim("[taro]")} Delta: ${formatDelta(delta)}`);
  }

  lines.push(`${pc.dim("[taro]")} .taro/grades/ updated`);

  for (const comment of result.followUpComments) {
    lines.push(`${pc.dim("[taro]")} Follow-up: ${comment}`);
  }

  return lines;
}

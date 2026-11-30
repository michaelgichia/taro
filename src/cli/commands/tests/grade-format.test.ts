import { describe, expect, it } from "vitest";

import type {
  GradeBatchResult,
  GradedFile,
} from "#cli/commands/grade-batch.ts";
import {
  formatGradeResult,
  GRADE_COMMENT_MARKER,
  gradeResultSchema,
} from "#cli/commands/grade-format.ts";

const file: GradedFile = {
  fileId: "012345abcdef",
  testFile: "src/Form.test.tsx",
  packagePath: ".",
  overall: 70,
  grade: "C",
  status: "graded",
  requiresReview: false,
  dimensions: { queries: 80, assertions: 70, structure: 65, boundaries: 65 },
  evidence: "code-only",
  previousOverall: 75,
  previousRubricVersion: 2,
  delta: -5,
  baseline: 75,
  reasons: [
    {
      code: "loose-payload",
      dimension: "assertions",
      impact: "negative",
      weight: 5,
      message: "Loose payload | matcher",
    },
  ],
};
const result: GradeBatchResult = {
  rubricVersion: 2,
  taroVersion: "1.7.1",
  summary: {
    graded: 1,
    unchanged: 0,
    improved: 0,
    regressed: 1,
    compared: 1,
    new: 0,
    gate: "failed",
  },
  files: [file],
  failures: [],
};

describe("grade formats", () => {
  it.each(["text", "markdown"] as const)(
    "uses singular and plural file counts in %s",
    (format) => {
      const counts = [
        { graded: 0, expected: "0 files graded" },
        { graded: 1, expected: "1 file graded" },
        { graded: 2, expected: "2 files graded" },
      ];
      for (const { graded, expected } of counts) {
        const summary = { ...result.summary, graded };
        expect(formatGradeResult({ ...result, summary }, format)).toContain(
          expected
        );
      }
    }
  );

  it("prints a sticky Markdown marker, negative delta, and escaped issues", () => {
    const output = formatGradeResult(result, "markdown");
    expect(output.split("\n")[0]).toBe(GRADE_COMMENT_MARKER);
    expect(output).toContain("gate: FAILED");
    expect(output).toContain(
      "| src/Form.test.tsx | 70 | C | -5 | Loose payload \\| matcher |"
    );
  });

  it("omits rows after fifty and never prints a cross-rubric delta", () => {
    const files = Array.from({ length: 52 }, (_, index) => ({
      ...file,
      testFile: `src/Case${index}.test.tsx`,
      previousRubricVersion: 1,
    }));
    const output = formatGradeResult({ ...result, files }, "markdown");
    expect(output.match(/^\| src\//gmu)).toHaveLength(50);
    expect(output).toContain("2 additional files omitted.");
    expect(output).toContain("rubric changed (v1 to v2), delta not comparable");
    expect(output).not.toContain("| -5 |");
  });

  it("validates one stable JSON object", () => {
    expect(
      gradeResultSchema.parse(JSON.parse(formatGradeResult(result, "json")))
    ).toEqual(result);
    expect(
      gradeResultSchema.safeParse({ ...result, undocumented: true }).success
    ).toBe(false);
  });
});

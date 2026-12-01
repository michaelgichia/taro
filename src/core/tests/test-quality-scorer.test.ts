import { describe, expect, it } from "vitest";

import { gradeExistingTest } from "#core/existing-test-grader.ts";
import { scoreGeneratedTest } from "#core/scorer.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";

const accessibleSuite = `
describe('PaymentBanner', () => {
  it('renders the saved status', () => {
    render(<PaymentBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
  })
})
`;

describe("scoreTestQuality", () => {
  it("merges generation and grading families into one canonical overall", () => {
    const generation = scoreGeneratedTest(accessibleSuite, [
      {
        method: "getByRole",
        query: "screen.getByRole('status')",
        quality: "excellent",
      },
    ]);
    const grading = gradeExistingTest(accessibleSuite);
    const score = scoreTestQuality(accessibleSuite, [
      {
        method: "getByRole",
        query: "screen.getByRole('status')",
        quality: "excellent",
      },
    ]);

    expect(score.families.generation.total).toBe(generation.total);
    expect(score.families.grading.total).toBe(grading.total);
    const queries =
      (generation.dimensions.queryQuality + grading.dimensions.robustness * 4) /
      2;
    const assertions =
      (generation.dimensions.assertionSpecificity +
        grading.dimensions.assertionStrength * 5) /
      2;
    const structure =
      (generation.dimensions.testStructure +
        (grading.dimensions.readability / 15 +
          grading.dimensions.maintainability / 20) *
          50) /
      2;
    const boundaries =
      (generation.dimensions.boundaryIsolation +
        grading.dimensions.mockFidelity * 5) /
      2;
    expect(score.rubricDimensions).toEqual({
      queries,
      assertions,
      structure,
      boundaries,
    });
    expect(score.overall).toBe(
      Math.round(
        queries * 0.25 + assertions * 0.3 + structure * 0.2 + boundaries * 0.25
      )
    );
  });

  it("keeps full query credit when accessible queries pass code-only scoring", () => {
    const recordingAware = scoreGeneratedTest(accessibleSuite, []);
    const hybrid = scoreTestQuality(accessibleSuite, {
      queryResults: [],
      queryEvidencePolicy: "code-only",
    });

    expect(recordingAware.dimensions.queryQuality).toBe(100);
    expect(hybrid.families.generation.dimensions.queryQuality).toBe(100);
    expect(hybrid.families.generation.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "code-only-query-scoring",
          impact: "neutral",
          weight: 0,
        }),
      ])
    );
  });
});

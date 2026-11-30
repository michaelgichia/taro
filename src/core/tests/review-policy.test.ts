import { describe, expect, it } from "vitest";

import {
  passesScoreGate,
  resolveTargetScoreGateConfig,
} from "#cli/commands/min-score.ts";
import { requiresReview } from "#core/review-policy.ts";
import { calculateGeneratedTestQualityWeight } from "#core/state-weighting.ts";
import {
  makeGeneratedTestRecord,
  makeHybridScoreResult,
} from "#tests/score-fixtures.ts";

describe("review policy", () => {
  it("flags a low overall or a blocker but clears an advisory above the threshold", () => {
    expect(requiresReview({ overall: 59, reasons: [] })).toBe(true);
    expect(requiresReview({ overall: 60, reasons: [] })).toBe(false);
    expect(
      requiresReview({
        overall: 95,
        reasons: [{ impact: "negative", severity: "blocker" }],
      })
    ).toBe(true);
    expect(
      requiresReview({
        overall: 72,
        reasons: [{ impact: "negative", severity: "advisory" }],
      })
    ).toBe(false);
    expect(
      requiresReview({
        overall: 95,
        reasons: [{ impact: "neutral", severity: "blocker" }],
      })
    ).toBe(false);
  });

  it("flags a repository contract issue or any marker problem", () => {
    const clean = { overall: 95, reasons: [] };
    expect(requiresReview({ ...clean, repoContractIssueCount: 1 })).toBe(true);
    expect(
      requiresReview({ ...clean, markerQualityGate: { failing: true } })
    ).toBe(true);
    expect(
      requiresReview({
        ...clean,
        markerDiagnostics: { placementConflicts: 0, placementCorrections: 1 },
      })
    ).toBe(true);
    expect(
      requiresReview({
        ...clean,
        markerDiagnostics: { placementConflicts: 1, placementCorrections: 0 },
      })
    ).toBe(true);
  });

  it("gives equally scored tests different learning weights when review is required", () => {
    const record = makeGeneratedTestRecord({
      testFile: "src/Clean.test.tsx",
      scoreResult: makeHybridScoreResult({ overall: 90 }),
    });
    const clean = requiresReview({ overall: 90, reasons: [] });
    const blocked = requiresReview({
      overall: 90,
      reasons: [{ impact: "negative", severity: "blocker" }],
    });
    expect(
      calculateGeneratedTestQualityWeight({ ...record, requiresReview: clean })
    ).toBeGreaterThan(0.85);
    expect(
      calculateGeneratedTestQualityWeight({
        ...record,
        requiresReview: blocked,
      })
    ).toBe(0.85);
  });

  it("uses review for the default generation gate and the score for explicit thresholds", () => {
    const result = { overall: 95, requiresReview: true };
    expect(
      passesScoreGate(result, resolveTargetScoreGateConfig(undefined))
    ).toBe(false);
    expect(passesScoreGate(result, resolveTargetScoreGateConfig(95))).toBe(
      true
    );
    expect(passesScoreGate(result, resolveTargetScoreGateConfig(96))).toBe(
      false
    );
  });
});

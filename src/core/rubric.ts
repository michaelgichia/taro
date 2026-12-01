import { REASON_CATALOG } from "#core/reason-catalog.ts";
import { toGrade } from "#core/score-utils.ts";
import type { ExistingTestGradeDimensions } from "#types/existing-test-grade.ts";
import type { ScoreDimensions, ScoreResult } from "#types/score.ts";
import type { TaroGeneratedTestRecord } from "#types/state.ts";
import type { GradeDimensions, SnapshotReason } from "#types/store.ts";

export const RUBRIC_VERSION = 3;
export const RUBRIC_WEIGHTS = {
  queries: 0.25,
  assertions: 0.3,
  structure: 0.2,
  boundaries: 0.25,
} as const;

export function reasonPoints(reason: SnapshotReason): number {
  return reason.impact === "negative"
    ? reason.weight * RUBRIC_WEIGHTS[reason.dimension]
    : 0;
}

export function summarizePatternPoints(
  reasonsByFile: Iterable<readonly SnapshotReason[]>
): Record<string, { files: number; points: number }> {
  const patterns = new Map<string, { files: number; points: number }>();
  for (const reasons of reasonsByFile) {
    const seen = new Set<string>();
    for (const reason of reasons) {
      if (reason.impact !== "negative") continue;
      const counts = patterns.get(reason.code) ?? { files: 0, points: 0 };
      counts.points += reasonPoints(reason);
      if (!seen.has(reason.code)) counts.files += 1;
      seen.add(reason.code);
      patterns.set(reason.code, counts);
    }
  }
  return Object.fromEntries(patterns);
}

export const GENERATION_CAPS: Record<keyof ScoreDimensions, number> = {
  queryQuality: 100,
  assertionSpecificity: 100,
  testStructure: 100,
  boundaryIsolation: 100,
};
export const GRADING_CAPS: Record<keyof ExistingTestGradeDimensions, number> = {
  robustness: 25,
  readability: 15,
  assertionStrength: 20,
  mockFidelity: 20,
  maintainability: 20,
};

export function affectedShare(
  affected: number,
  total: number,
  floor = 0
): number {
  if (affected === 0 || total === 0) return 0;
  return Math.min(1, Math.max(floor, (2 * affected) / total));
}

export function applyDeductions<
  Reason extends { dimension: string; impact: string; weight: number },
>(
  reasons: Reason[],
  caps: Record<Reason["dimension"], number>
): { dimensions: Record<Reason["dimension"], number>; reasons: Reason[] } {
  const dimensions = { ...caps };
  const applied = reasons.map((reason) => {
    if (reason.impact !== "negative") return reason;
    const dimension = reason.dimension as Reason["dimension"];
    const weight = Math.min(reason.weight, dimensions[dimension]);
    dimensions[dimension] -= weight;
    return { ...reason, weight };
  });
  return { dimensions, reasons: applied };
}

export function roundRubricDimensions(
  dimensions: GradeDimensions
): GradeDimensions {
  return {
    queries: Math.round(dimensions.queries * 10) / 10,
    assertions: Math.round(dimensions.assertions * 10) / 10,
    structure: Math.round(dimensions.structure * 10) / 10,
    boundaries: Math.round(dimensions.boundaries * 10) / 10,
  };
}

function combineDimensions(
  generation: number | undefined,
  grading: number | undefined,
  fallback: number
): number {
  if (generation === undefined) return grading ?? fallback;
  if (grading === undefined) return generation;
  return (generation + grading) / 2;
}

export function combineRubricDimensions(
  quality: Pick<TaroGeneratedTestRecord["quality"], "families" | "overall">
): GradeDimensions {
  const generation = quality.families.generation?.dimensions;
  const grading = quality.families.grading?.dimensions;
  const fallback = quality.overall;
  return roundRubricDimensions({
    queries: combineDimensions(
      generation?.queryQuality,
      grading && grading.robustness * 4,
      fallback
    ),
    assertions: combineDimensions(
      generation?.assertionSpecificity,
      grading && grading.assertionStrength * 5,
      fallback
    ),
    structure: combineDimensions(
      generation?.testStructure,
      grading && (grading.readability / 15 + grading.maintainability / 20) * 50,
      fallback
    ),
    boundaries: combineDimensions(
      generation?.boundaryIsolation,
      grading && grading.mockFidelity * 5,
      fallback
    ),
  });
}

const generationDimensions = {
  queryQuality: "queries",
  assertionSpecificity: "assertions",
  testStructure: "structure",
  boundaryIsolation: "boundaries",
} as const;

const gradingDimensions = {
  robustness: "queries",
  assertionStrength: "assertions",
  readability: "structure",
  maintainability: "structure",
  mockFidelity: "boundaries",
} as const;

// These findings share a single deduction across the two analyzer budgets.
const sharedReasonWeights: Readonly<Partial<Record<string, number>>> = {
  "regex-text-matcher": 48,
  "loose-payload": 40,
  "no-assertions": 100,
};

// These measured findings use their full normalized weight in the hybrid rubric.
const fullAnalyzerWeights = new Set([
  "fire-event-usage",
  "generic-mock-call-assertions",
  "implementation-detail-assertions",
  "layout-coupled-selectors",
  "presence-only-assertions",
  "static-render-assertions",
  "unverified-scenario",
]);

function collectRubricReasons(
  { families }: Pick<TaroGeneratedTestRecord["quality"], "families">,
  legacy = false
): SnapshotReason[] {
  const { generation, grading } = families;
  const share = generation && grading ? 0.5 : 1;
  const combined = new Map<string, SnapshotReason>();
  function add(reason: SnapshotReason, scale: number): void {
    if (legacy) {
      combined.set(reason.code, reason);
      return;
    }
    const negative = reason.impact === "negative";
    const key = `${reason.code}:${reason.impact}`;
    const current = combined.get(key);
    const analyzerScale = fullAnalyzerWeights.has(reason.code)
      ? scale / share
      : scale;
    const contribution = negative
      ? reason.weight * analyzerScale
      : reason.weight;
    const sharedWeight =
      negative && current && sharedReasonWeights[reason.code];
    const weight =
      current && sharedWeight
        ? Math.min(sharedWeight, current.weight + contribution)
        : Math.max(current?.weight ?? 0, contribution);
    combined.set(key, {
      ...reason,
      dimension:
        current && negative
          ? (REASON_CATALOG[reason.code]?.dimension ?? current.dimension)
          : reason.dimension,
      weight,
      severity: current?.severity === "blocker" ? "blocker" : reason.severity,
    });
  }
  for (const reason of generation?.reasons ?? []) {
    const { dimension, message: _message, ...reasonDetails } = reason;
    add(
      { ...reasonDetails, dimension: generationDimensions[dimension] },
      share
    );
  }
  for (const reason of grading?.reasons ?? []) {
    const { dimension, message: _message, ...reasonDetails } = reason;
    const target = gradingDimensions[dimension];
    const scale = (target === "structure" ? 50 : 100) / GRADING_CAPS[dimension];
    add({ ...reasonDetails, dimension: target }, scale * share);
  }
  return [...combined.values()];
}

export function summarizeRubric(
  quality: Pick<TaroGeneratedTestRecord["quality"], "families" | "overall">,
  legacy = false
): { dimensions: GradeDimensions; reasons: SnapshotReason[] } {
  const reasons = collectRubricReasons(quality, legacy);
  if (legacy || !quality.families.generation || !quality.families.grading)
    return { dimensions: combineRubricDimensions(quality), reasons };
  const scored = applyDeductions(capWeakAssertionDeductions(reasons), {
    queries: 100,
    assertions: 100,
    structure: 100,
    boundaries: 100,
  });
  return {
    dimensions: roundRubricDimensions(scored.dimensions),
    reasons: scored.reasons,
  };
}

const weakAssertionCodes = new Set([
  "visibility-assertions-only",
  "weak-assertions-only",
  "presence-only-assertions",
]);

function isWeakAssertionDeduction(reason: SnapshotReason): boolean {
  return (
    reason.dimension === "assertions" &&
    reason.impact === "negative" &&
    weakAssertionCodes.has(reason.code)
  );
}

function capWeakAssertionDeductions(
  reasons: SnapshotReason[]
): SnapshotReason[] {
  const weights = reasons
    .filter(isWeakAssertionDeduction)
    .map(({ weight }) => weight);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const cap = Math.max(0, ...weights) * 1.25;
  if (total <= cap) return reasons;
  return reasons.map((reason) =>
    isWeakAssertionDeduction(reason)
      ? { ...reason, weight: reason.weight * (cap / total) }
      : reason
  );
}

export function hasTraceableDimensions(
  dimensions: GradeDimensions,
  reasons: readonly SnapshotReason[]
): boolean {
  const deduction = { queries: 0, assertions: 0, structure: 0, boundaries: 0 };
  for (const reason of reasons) {
    if (reason.impact === "negative")
      deduction[reason.dimension] += reason.weight;
  }
  return (Object.keys(deduction) as (keyof GradeDimensions)[]).every(
    (dimension) =>
      Math.abs(100 - dimensions[dimension] - deduction[dimension]) <= 0.051
  );
}

export function scoreRubric(dimensions: GradeDimensions): number {
  return Math.round(
    dimensions.queries * RUBRIC_WEIGHTS.queries +
      dimensions.assertions * RUBRIC_WEIGHTS.assertions +
      dimensions.structure * RUBRIC_WEIGHTS.structure +
      dimensions.boundaries * RUBRIC_WEIGHTS.boundaries
  );
}

export function gradeRubric(
  overall: number,
  reasons: readonly SnapshotReason[]
): Pick<ScoreResult, "grade" | "gradeCappedBy"> {
  const uncapped = toGrade(overall);
  if (uncapped !== "A") return { grade: uncapped };

  let highest: SnapshotReason | undefined;
  for (const reason of reasons) {
    if (
      reason.impact === "negative" &&
      reason.severity === "blocker" &&
      (!highest || reason.weight > highest.weight)
    )
      highest = reason;
  }
  return highest
    ? { grade: toGrade(overall, true), gradeCappedBy: highest.code }
    : { grade: uncapped };
}

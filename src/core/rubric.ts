import type { ExistingTestGradeDimensions } from "#types/existing-test-grade.ts";
import type { ScoreDimensions } from "#types/score.ts";
import type { TaroGeneratedTestRecord } from "#types/state.ts";
import type { GradeDimensions, SnapshotReason } from "#types/store.ts";

export const RUBRIC_VERSION = 2;
export const RUBRIC_WEIGHTS = {
  queries: 0.25,
  assertions: 0.3,
  structure: 0.2,
  boundaries: 0.25,
} as const;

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

export function rubricReasons(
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
    const key = `${reason.code}:${reason.dimension}:${reason.impact}`;
    const current = combined.get(key);
    const weight =
      reason.impact === "negative"
        ? (current?.weight ?? 0) + reason.weight * scale
        : Math.max(current?.weight ?? 0, reason.weight);
    combined.set(key, {
      ...reason,
      weight,
      severity: current?.severity === "blocker" ? "blocker" : reason.severity,
    });
  }
  for (const reason of generation?.reasons ?? []) {
    const { code, dimension, impact, weight, severity } = reason;
    add(
      {
        code,
        dimension: generationDimensions[dimension],
        impact,
        weight,
        severity,
      },
      share
    );
  }
  for (const reason of grading?.reasons ?? []) {
    const { code, dimension, impact, weight, severity } = reason;
    const target = gradingDimensions[dimension];
    const scale = (target === "structure" ? 50 : 100) / GRADING_CAPS[dimension];
    add({ code, dimension: target, impact, weight, severity }, scale * share);
  }
  return [...combined.values()];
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

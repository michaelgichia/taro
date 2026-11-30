import type { TaroGeneratedTestRecord } from "#types/state.ts";
import type { GradeDimensions } from "#types/store.ts";

export const RUBRIC_VERSION = 2;
export const RUBRIC_WEIGHTS = {
  queries: 0.25,
  assertions: 0.3,
  structure: 0.2,
  boundaries: 0.25,
} as const;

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
  return {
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
  };
}

export function scoreRubric(dimensions: GradeDimensions): number {
  return Math.round(
    dimensions.queries * RUBRIC_WEIGHTS.queries +
      dimensions.assertions * RUBRIC_WEIGHTS.assertions +
      dimensions.structure * RUBRIC_WEIGHTS.structure +
      dimensions.boundaries * RUBRIC_WEIGHTS.boundaries
  );
}

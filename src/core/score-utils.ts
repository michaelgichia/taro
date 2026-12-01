import { REASON_CATALOG } from "#core/reason-catalog.ts";
import type { ScoreGradeLetter } from "#types/score.ts";

export const IMPLEMENTATION_DETAIL_ASSERTION_REGEX =
  /\.(?:(?:toHaveClass|toHaveStyle)\s*\(|toHaveAttribute\s*\(\s*(?:"class"|'class'|`class`)\s*(?=[,)]))/g;

export function clampScore(score: number): number {
  return Math.min(100, Math.max(0, Math.round(score)));
}

export function toGrade(total: number, hasBlocker = false): ScoreGradeLetter {
  if (total >= 90) return hasBlocker ? "B" : "A";
  if (total >= 80) return "B";
  if (total >= 70) return "C";
  if (total >= 60) return "D";
  return "F";
}
export function formatGradeLabel(
  grade: ScoreGradeLetter,
  gradeCappedBy?: string
): string {
  if (!gradeCappedBy) return grade;
  const title = REASON_CATALOG[gradeCappedBy]?.title ?? gradeCappedBy;
  return `${grade} (capped: ${title})`;
}

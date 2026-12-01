export const IMPLEMENTATION_DETAIL_ASSERTION_REGEX =
  /\.(?:(?:toHaveClass|toHaveStyle)\s*\(|toHaveAttribute\s*\(\s*(?:"class"|'class'|`class`)\s*(?=[,)]))/g;

export function clampScore(score: number): number {
  return Math.min(100, Math.max(0, Math.round(score)));
}

export function toGrade(total: number): "A" | "B" | "C" | "D" | "F" {
  if (total >= 90) return "A";
  if (total >= 80) return "B";
  if (total >= 70) return "C";
  if (total >= 60) return "D";
  return "F";
}

import type {
  MarkerQualityGateState,
  MarkerReviewDiagnostics,
} from "#types/score.ts";

export function requiresReview(result: {
  overall: number;
  reasons: readonly { impact: string; severity?: string }[];
  repoContractIssueCount?: number;
  markerQualityGate?: Pick<MarkerQualityGateState, "failing">;
  markerDiagnostics?: Pick<
    MarkerReviewDiagnostics,
    "placementConflicts" | "placementCorrections"
  >;
}): boolean {
  return (
    result.overall < 60 ||
    result.reasons.some(
      (reason) => reason.impact === "negative" && reason.severity === "blocker"
    ) ||
    (result.repoContractIssueCount ?? 0) > 0 ||
    result.markerQualityGate?.failing === true ||
    (result.markerDiagnostics?.placementConflicts ?? 0) > 0 ||
    (result.markerDiagnostics?.placementCorrections ?? 0) > 0
  );
}

import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildMockReviewFindings } from "#cli/commands/mock-review-findings.ts";
import type { MockAnalysis } from "#core/mock-intelligence.ts";

const projectRoot = process.cwd();
const outputPath = join(projectRoot, "src/tests/Candidate.test.tsx");
const candidate = "it('shows the heading', () => { expect(screen.getByRole('heading')).toHaveTextContent('Welcome') })";
const analysis: MockAnalysis = {
  source: "repo-scan",
  packagePath: ".",
  conventions: null,
  recommendations: [],
  repeatedTargets: [],
  mutationLifecycles: [{ file: "src/tests/Other.test.tsx", stages: ["loading", "success"], evidence: [] }],
  interactionContracts: [],
  instabilityWarnings: [{ file: "src/tests/Other.test.tsx", kind: "per-test-churn", reason: "Other test resets mocks", evidence: [] }],
  sharedMockFactories: [],
  boundaryProfiles: [],
  inlineSafeMockTargets: [],
  preferredSharedMocks: {},
  forbidMocks: [],
  preferredBoundaryImplementations: {},
  forbidBoundaryTargets: [],
  queryHookPolicy: "avoid",
  companionPolicy: "heuristic",
  enabledContractFamilies: ["mutation-form"],
};

describe("mock review evidence ownership", () => {
  it("keeps repository findings visible at their actual source without accusing unrelated candidates", () => {
    const findings = buildMockReviewFindings({ candidateSelected: true, projectRoot, outputPath, selectedCode: candidate, mockAnalysis: analysis });
    expect(findings.map(({ severity, category }) => ({ severity, category }))).toEqual([
      { severity: "HIGH", category: "repo-mock-instability" },
      { severity: "ADVISORY", category: "repo-mock-lifecycle" },
    ]);
    expect(findings.every((finding) => finding.message.includes("src/tests/Other.test.tsx"))).toBe(true);
  });

  it("retains HIGH for actual candidate instability without history", () => {
    const findings = buildMockReviewFindings({
      candidateSelected: true, projectRoot, outputPath, mockAnalysis: null,
      selectedCode: "it('shows a result', () => { vi.mock('external', () => ({})); expect(screen.getByRole('status')).toHaveTextContent('Ready') })",
    });
    expect(findings).toContainEqual(expect.objectContaining({ severity: "HIGH", category: "mock-instability" }));
  });

  it("retains the target mutation lifecycle warning for matching evidence or an explicit recorder suite contract", () => {
    const matching = { ...analysis, mutationLifecycles: [{ ...analysis.mutationLifecycles[0], file: "src/tests/Candidate.test.tsx" }] };
    const base = { candidateSelected: true, projectRoot, outputPath, selectedCode: candidate };
    const scoped = buildMockReviewFindings({ ...base, mockAnalysis: matching });
    expect(scoped).toContainEqual(expect.objectContaining({ severity: "ADVISORY", category: "mock-lifecycle" }));
    const recording = buildMockReviewFindings({ ...base, mockAnalysis: analysis, suiteWarnings: ["Repo mutation lifecycle evidence was detected"] });
    expect(recording).toContainEqual(expect.objectContaining({ severity: "ADVISORY", category: "mock-lifecycle" }));
  });

  it("preserves forbidden boundary findings and does not review an unselected candidate", () => {
    const base = { projectRoot, outputPath, selectedCode: candidate, mockAnalysis: analysis, boundaryPolicyWarnings: ["forbidden module"] };
    expect(buildMockReviewFindings({ ...base, candidateSelected: true })).toContainEqual(expect.objectContaining({ severity: "HIGH", category: "mock-boundary" }));
    expect(buildMockReviewFindings({ ...base, candidateSelected: false })).toEqual([]);
  });
});

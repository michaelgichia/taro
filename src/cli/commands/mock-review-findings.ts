import type { Finding } from "#core/findings-reporter.ts";
import type { MockAnalysis } from "#core/mock-intelligence.ts";
import { detectRepoContractIssues } from "#core/repo-contracts.ts";
import { detectMockInstabilityInFiles } from "#core/state-mock-analysis.ts";
import { toRepoPath } from "#core/state-paths.ts";

const MODULE_MOCK_REGEX = /(?:vi|jest)\.mock\s*\(/u;
const MUTATION_ERROR_COVERAGE_REGEX =
  /mockRejectedValue(?:Once)?\(|(?:getByRole|findByRole|queryByRole)\(\s*['"]alert['"]/u;
const SHARED_FACTORY_STRATEGY = "shared-module-factory";

function hasModuleMockForTarget(code: string, target: string): boolean {
  return (
    code.includes(`vi.mock('${target}'`) ||
    code.includes(`vi.mock("${target}"`) ||
    code.includes(`jest.mock('${target}'`) ||
    code.includes(`jest.mock("${target}"`)
  );
}

function getPreferredSharedMockHint(
  code: string,
  mockAnalysis: MockAnalysis | null
): { importPath: string; target: string } | null {
  if (!mockAnalysis) {
    return null;
  }

  for (const [target, importPath] of Object.entries(
    mockAnalysis.preferredSharedMocks
  )) {
    if (hasModuleMockForTarget(code, target)) {
      return { importPath, target };
    }
  }

  for (const profile of mockAnalysis.boundaryProfiles) {
    if (
      profile.strategy === SHARED_FACTORY_STRATEGY &&
      profile.supportImportPath &&
      hasModuleMockForTarget(code, profile.target)
    ) {
      return { importPath: profile.supportImportPath, target: profile.target };
    }
  }

  return null;
}

function shouldTriggerMutationLifecycleReview(
  code: string,
  mockAnalysis: MockAnalysis | null,
  suiteWarnings: string[],
  matchesOutput: (file: string) => boolean
): boolean {
  if (
    suiteWarnings.some((warning) =>
      warning.includes("Repo mutation lifecycle evidence was detected")
    )
  ) {
    return true;
  }

  if (!mockAnalysis) {
    return false;
  }

  const hasMutationSignals =
    mockAnalysis.mutationLifecycles.some((pattern) => matchesOutput(pattern.file)) ||
    mockAnalysis.interactionContracts.some(
      (contract) => contract.kind === "mutation-form" && matchesOutput(contract.file)
    );

  return hasMutationSignals && !MUTATION_ERROR_COVERAGE_REGEX.test(code);
}

export function buildMockReviewFindings(params: {
  boundaryPolicyWarnings?: string[];
  candidateSelected: boolean;
  mockAnalysis: MockAnalysis | null;
  outputPath: string;
  projectRoot: string;
  selectedCode: string;
  suiteWarnings?: string[];
}): Finding[] {
  const {
    boundaryPolicyWarnings = [],
    candidateSelected,
    mockAnalysis,
    outputPath,
    projectRoot,
    selectedCode,
    suiteWarnings = [],
  } = params;

  if (!candidateSelected) {
    return [];
  }

  const findings: Finding[] = [];
  const repoIssues = detectRepoContractIssues(selectedCode);
  const hasAnyMockSurface = MODULE_MOCK_REGEX.test(selectedCode);
  const outputRepoPath = toRepoPath(projectRoot, outputPath);
  const matchesOutput = (file: string) =>
    outputRepoPath !== null && toRepoPath(projectRoot, file) === outputRepoPath;

  if (boundaryPolicyWarnings.length > 0) {
    findings.push({
      severity: "HIGH",
      category: "mock-boundary",
      message:
        `Generated test still carries mock boundary warnings that should trigger rtl-mocks review: ` +
        `${boundaryPolicyWarnings[0]} (${outputPath}).`,
    });
  }

  const instabilityIssues = repoIssues
    .filter((issue) =>
      [
        "shared-mutable-mock-state",
        "mixed-reset-boundary",
        "component-mock-reimplementation",
        "dynamic-prop-shape-dispatcher",
        "overloaded-hoisted-state",
      ].includes(issue.code)
    )
    .map((issue) => issue.message);
  const topRepoInstabilityIssue = instabilityIssues[0] ?? null;
  // Scan the selected code, not an arbitrary historical repository test.
  // Keep the historical findings visible with their actual owning files.
  const candidateInstability = detectMockInstabilityInFiles(projectRoot, [
    { path: outputPath, content: selectedCode },
  ])[0];
  if (topRepoInstabilityIssue || candidateInstability) {
    findings.push({
      severity: "HIGH",
      category: "mock-instability",
      message: `${topRepoInstabilityIssue ?? candidateInstability?.reason} (${outputPath}).`,
    });
  }

  const repoWarnings = mockAnalysis?.instabilityWarnings ?? [];
  if (repoWarnings.length > 0) {
    const first = repoWarnings[0];
    findings.push({
      severity: "HIGH",
      category: "repo-mock-instability",
      message: `Repository scan recorded ${repoWarnings.length} mock instability finding(s); first: ${first.file}: ${first.reason}. Review at the owning test(s), not as evidence against the generated candidate.`,
    });
  }

  if (
    shouldTriggerMutationLifecycleReview(
      selectedCode,
      mockAnalysis,
      suiteWarnings,
      matchesOutput
    )
  ) {
    findings.push({
      severity: "ADVISORY",
      category: "mock-lifecycle",
      message: `Repo mutation lifecycle evidence suggests ${outputPath} may need loading or failure companion coverage before final acceptance.`,
    });
  }

  const otherLifecycleFiles = new Set([
    ...(mockAnalysis?.mutationLifecycles ?? []).map((pattern) => pattern.file),
    ...(mockAnalysis?.interactionContracts ?? [])
      .filter((contract) => contract.kind === "mutation-form")
      .map((contract) => contract.file),
  ].filter((file) => !matchesOutput(file)));
  if (otherLifecycleFiles.size) {
    findings.push({
      severity: "ADVISORY",
      category: "repo-mock-lifecycle",
      message: `Repository mutation lifecycle evidence exists in ${otherLifecycleFiles.size} other test(s), including ${[...otherLifecycleFiles][0]}. Use it as a convention exemplar, not proof that this candidate has a mutation flow.`,
    });
  }

  const sharedMockHint =
    hasAnyMockSurface && getPreferredSharedMockHint(selectedCode, mockAnalysis);
  if (sharedMockHint) {
    findings.push({
      severity: "ADVISORY",
      category: "mock-support",
      message:
        `Generated test mocks ${sharedMockHint.target} inline even though repo state prefers shared support at ` +
        `${sharedMockHint.importPath}; trigger rtl-mocks review before finalizing ${outputPath}.`,
    });
  }

  return findings;
}

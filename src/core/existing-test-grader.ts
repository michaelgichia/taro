import { findingScope, matchingLines } from "#core/finding-scope.ts";
import {
  detectRepoContractIssues,
  formatRepoContractReason,
} from "#core/repo-contracts.ts";
import { affectedShare, applyDeductions, GRADING_CAPS } from "#core/rubric.ts";
import { toGrade } from "#core/score-utils.ts";
import {
  analyzeTestCode,
  type TestCodeAnalysis,
} from "#core/scorer.ts";
import type {
  ExistingTestGradeDimensions,
  ExistingTestGradeReason,
  ExistingTestGradeResult,
  ExistingTestGradeSignals,
} from "#types/existing-test-grade.ts";

const PRESENCE_ASSERTION_REGEX = /\btoBeInTheDocument\s*\(/g;
const VISIBILITY_ASSERTION_REGEX = /\btoBeVisible\s*\(/g;
const PAYLOAD_ASSERTION_REGEX = /\btoHaveBeen(?:Nth|Last)?CalledWith\s*\(/g;
const MOCK_CALL_ASSERTION_REGEX = /\btoHaveBeenCalled(?:Times|Once)?\s*\(/g;
const ROLE_QUERY_REGEX = /\b(?:get|query|find)(?:All)?ByRole\s*\(/g;
const LABEL_QUERY_REGEX = /\b(?:get|query|find)(?:All)?ByLabelText\s*\(/g;
const PLACEHOLDER_QUERY_REGEX =
  /\b(?:get|query|find)(?:All)?ByPlaceholderText\s*\(/g;
const TEXT_QUERY_REGEX = /\b(?:get|query|find)(?:All)?ByText\s*\(/g;
const POSITIONAL_ROLE_QUERY_REGEX =
  /\b(?:getAllByRole|queryAllByRole|findAllByRole)\s*\([^\n]*\)\s*\[\s*\d+\s*\]/g;
const SHARED_MOCK_IMPORT_REGEX =
  /from\s+["'][^"']*(?:tests\/mocks|__mocks__)[^"']*["']/g;
const PASSTHROUGH_MODULE_MOCK_REGEX =
  /\b(?:vi|jest)\.mock\s*\([\s\S]*?\bimportOriginal\b[\s\S]*?\bconst\s+actual\s*=\s*await\s+importOriginal(?:<[^>]+>)?\s*\([\s\S]*?\)\s*;[\s\S]*?\breturn\s*\{[\s\S]*?\.\.\.\s*actual\b[\s\S]*?\}/g;
const RENDER_HELPER_IMPORT_REGEX =
  /(?:renderWith[A-Z]\w*|from\s+["'][^"']*tests\/render[^"']*["'])/g;
const SETUP_HELPER_REGEX =
  /\b(?:const|function)\s+(setup|build[A-Z]\w*|render[A-Z]\w*|open[A-Z]\w*|make[A-Z]\w*|create[A-Z]\w*Props|with[A-Z]\w*)\b/g;
const BEFORE_EACH_REGEX = /\bbeforeEach\s*\(/g;
const FULL_MODULE_MOCK_REGEX =
  /\b(?:vi|jest)\.mock\s*\(\s*["'][^."'][^"']*["']\s*,/u;
const MOCK_RESET_REGEX =
  /\.(?:mockClear|mockReset|mockRestore)\s*\(|\breset[A-Z]\w*\s*\(/g;
const BASE_PROPS_REGEX = /\b(?:BASE|DEFAULT)_[A-Z0-9_]*PROPS\b|\bbaseProps\b/g;

const ISSUE_REASON_CONFIG: Record<
  string,
  {
    dimension: keyof ExistingTestGradeDimensions;
    weight: number;
    severity?: "advisory" | "blocker";
  }
> = {
  "helper-assertion": {
    dimension: "maintainability",
    weight: 5,
    severity: "advisory",
  },
  "query-to-be-defined": {
    dimension: "assertionStrength",
    weight: 4,
    severity: "advisory",
  },
  "loose-payload": {
    dimension: "assertionStrength",
    weight: 8,
    severity: "advisory",
  },
  "shared-mutable-mock-state": {
    dimension: "mockFidelity",
    weight: 6,
    severity: "advisory",
  },
  "split-async-mock-assertions": {
    dimension: "assertionStrength",
    weight: 4,
    severity: "advisory",
  },
  "manual-dom-repair": {
    dimension: "maintainability",
    weight: 7,
    severity: "blocker",
  },
  "regex-text-matcher": {
    dimension: "robustness",
    weight: 8,
    severity: "advisory",
  },
  "mixed-reset-boundary": {
    dimension: "maintainability",
    weight: 4,
    severity: "advisory",
  },
  "generic-component-contract": {
    dimension: "readability",
    weight: 3,
    severity: "advisory",
  },
  "incomplete-asset-mock": {
    dimension: "mockFidelity",
    weight: 4,
    severity: "advisory",
  },
  "component-mock-reimplementation": {
    dimension: "mockFidelity",
    weight: 14,
    severity: "blocker",
  },
  "dynamic-prop-shape-dispatcher": {
    dimension: "mockFidelity",
    weight: 10,
    severity: "blocker",
  },
  "duplicate-const-source": {
    dimension: "maintainability",
    weight: 6,
    severity: "blocker",
  },
  "overloaded-hoisted-state": {
    dimension: "maintainability",
    weight: 5,
    severity: "advisory",
  },
};

function countMatches(input: string, pattern: RegExp): number {
  return input.match(pattern)?.length ?? 0;
}

function clamp(value: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(max, Math.round(value)));
}

function collectSignals(
  code: string,
  analysis: TestCodeAnalysis
): ExistingTestGradeSignals {
  return {
    roleQueryCount: countMatches(code, ROLE_QUERY_REGEX),
    labelQueryCount: countMatches(code, LABEL_QUERY_REGEX),
    placeholderQueryCount: countMatches(code, PLACEHOLDER_QUERY_REGEX),
    textQueryCount: countMatches(code, TEXT_QUERY_REGEX),
    testIdQueryCount: analysis.testIdQueryCountFromCode,
    querySelectorCount: analysis.layoutQueryCount,
    positionalRoleQueryCount: countMatches(code, POSITIONAL_ROLE_QUERY_REGEX),
    payloadAssertionCount: countMatches(code, PAYLOAD_ASSERTION_REGEX),
    strongAssertionCount: analysis.strongAssertionCount,
    presenceAssertionCount: countMatches(code, PRESENCE_ASSERTION_REGEX),
    visibilityAssertionCount: countMatches(code, VISIBILITY_ASSERTION_REGEX),
    mockCallAssertionCount: countMatches(code, MOCK_CALL_ASSERTION_REGEX),
    sharedMockImportCount: countMatches(code, SHARED_MOCK_IMPORT_REGEX),
    passthroughModuleMockCount: countMatches(
      code,
      PASSTHROUGH_MODULE_MOCK_REGEX
    ),
    setupHelperCount:
      countMatches(code, SETUP_HELPER_REGEX) +
      countMatches(code, BASE_PROPS_REGEX),
    renderHelperImportCount: countMatches(code, RENDER_HELPER_IMPORT_REGEX),
    beforeEachCount: countMatches(code, BEFORE_EACH_REGEX),
    mockResetCount: countMatches(code, MOCK_RESET_REGEX),
    lineCount: code.split(/\r?\n/u).filter((line) => line.trim().length > 0)
      .length,
  };
}

function pushReason(
  reasons: ExistingTestGradeReason[],
  reason: ExistingTestGradeReason
) {
  reasons.push(reason);
}

function collectRobustnessReasons(
  code: string,
  signals: ExistingTestGradeSignals,
  analysis: TestCodeAnalysis,
  reasons: ExistingTestGradeReason[]
): void {
  const queryCount = analysis.queryCount + analysis.layoutQueryCount;
  if (signals.roleQueryCount > 0) {
    pushReason(reasons, {
      code: "role-queries",
      dimension: "robustness",
      impact: "positive",
      weight: 10,
      message:
        "Primary interactions use role queries, which are the most stable RTL selector family.",
    });
  }

  if (signals.testIdQueryCount > 0) {
    pushReason(reasons, {
      code: "test-id-queries",
      dimension: "robustness",
      impact: "negative",
      weight: 3 * affectedShare(signals.testIdQueryCount, queryCount),
      ...findingScope(
        signals.testIdQueryCount,
        queryCount,
        "queries",
        analysis.lines.testIdQueries
      ),
      message: `${signals.testIdQueryCount} of ${queryCount} queries use test IDs.`,
      severity: "advisory",
    });
  }

  if (
    signals.placeholderQueryCount > 0 &&
    signals.roleQueryCount === 0 &&
    signals.labelQueryCount === 0
  ) {
    pushReason(reasons, {
      code: "placeholder-queries",
      dimension: "robustness",
      impact: "negative",
      weight: 4 * affectedShare(signals.placeholderQueryCount, queryCount),
      ...findingScope(
        signals.placeholderQueryCount,
        queryCount,
        "queries",
        matchingLines(code, PLACEHOLDER_QUERY_REGEX)
      ),
      message: `${signals.placeholderQueryCount} of ${queryCount} queries use placeholders without a role or label query in the suite.`,
      severity: "advisory",
    });
  }

  if (signals.querySelectorCount > 0) {
    pushReason(reasons, {
      code: "layout-coupled-selectors",
      dimension: "robustness",
      impact: "negative",
      weight: 25 * affectedShare(signals.querySelectorCount, queryCount),
      ...findingScope(
        signals.querySelectorCount,
        queryCount,
        "queries",
        analysis.lines.layoutQueries
      ),
      message: `${signals.querySelectorCount} of ${queryCount} queries use DOM traversal selectors such as querySelector() or closest().`,
      severity: "blocker",
    });
  }

  if (signals.positionalRoleQueryCount > 0) {
    pushReason(reasons, {
      code: "positional-role-query",
      dimension: "robustness",
      impact: "negative",
      weight: 8,
      message:
        "The suite indexes into getAllByRole-style queries instead of targeting a stable accessible name.",
      severity: "blocker",
    });
  }

  if (/render\s*\(\s*<App\s*\/?/u.test(code)) {
    pushReason(reasons, {
      code: "placeholder-render-target",
      dimension: "robustness",
      impact: "negative",
      weight: 5,
      message:
        "The test renders a placeholder app shell rather than the concrete repo component under test.",
      severity: "advisory",
    });
  }
}

function collectReadabilityReasons(
  signals: ExistingTestGradeSignals,
  reasons: ExistingTestGradeReason[]
): void {
  if (signals.setupHelperCount > 0) {
    pushReason(reasons, {
      code: "shared-fixtures",
      dimension: "readability",
      impact: "positive",
      weight: 4,
      message:
        "The suite centralizes setup or fixture construction instead of repeating inline props in every test.",
    });
  }

  if (signals.lineCount > 260) {
    pushReason(reasons, {
      code: "large-suite",
      dimension: "readability",
      impact: "negative",
      weight: 1,
      message:
        "The test file is large enough that the intent becomes harder to scan quickly.",
      severity: "advisory",
    });
  }
}

function collectAssertionReasons(
  signals: ExistingTestGradeSignals,
  scenarios: TestCodeAnalysis,
  reasons: ExistingTestGradeReason[]
): void {
  if (signals.payloadAssertionCount > 0) {
    pushReason(reasons, {
      code: "exact-payload-assertions",
      dimension: "assertionStrength",
      impact: "positive",
      weight: 7,
      message:
        "The suite asserts exact mutation payloads instead of stopping at generic mock-call checks.",
    });
  }

  if (scenarios.genericMockOnlyTestCount > 0) {
    pushReason(reasons, {
      code: "generic-mock-call-assertions",
      dimension: "assertionStrength",
      impact: "negative",
      weight:
        16 *
        affectedShare(
          scenarios.genericMockOnlyTestCount,
          scenarios.assertionBlockCount
        ),
      ...findingScope(
        scenarios.genericMockOnlyTestCount,
        scenarios.assertionBlockCount,
        "blocks",
        scenarios.lines.genericMockBlocks
      ),
      message: `${scenarios.genericMockOnlyTestCount} of ${scenarios.assertionBlockCount} test blocks assert only mock call presence or count.`,
      severity: "advisory",
    });
  }

  if (scenarios.implementationDetailAssertionCount > 0) {
    pushReason(reasons, {
      code: "implementation-detail-assertions",
      dimension: "assertionStrength",
      impact: "negative",
      weight:
        4 *
        affectedShare(
          scenarios.implementationDetailAssertionCount,
          scenarios.assertionCount
        ),
      ...findingScope(
        scenarios.implementationDetailAssertionCount,
        scenarios.assertionCount,
        "assertions",
        scenarios.lines.implementationAssertions
      ),
      message: `${scenarios.implementationDetailAssertionCount} of ${scenarios.assertionCount} assertions check classes or styles.`,
      severity: "advisory",
    });
  }

  if (!scenarios.hasRecognizedAssertion) {
    pushReason(reasons, {
      code: "no-assertions",
      dimension: "assertionStrength",
      impact: "negative",
      weight: 20,
      message: "The test has no load-bearing assertions.",
      severity: "blocker",
    });
  }

  if (scenarios.weakOnlyTestCount > 0) {
    pushReason(reasons, {
      code: "presence-only-assertions",
      dimension: "assertionStrength",
      impact: "negative",
      weight:
        11.2 *
        affectedShare(
          scenarios.weakOnlyTestCount,
          scenarios.assertionBlockCount
        ),
      ...findingScope(
        scenarios.weakOnlyTestCount,
        scenarios.assertionBlockCount,
        "blocks",
        scenarios.lines.weakBlocks
      ),
      message: `${scenarios.weakOnlyTestCount} of ${scenarios.assertionBlockCount} test blocks assert only presence or visibility.`,
      severity: "advisory",
    });
  }
}

function collectMockReasons(
  code: string,
  signals: ExistingTestGradeSignals,
  reasons: ExistingTestGradeReason[]
): void {
  if (signals.sharedMockImportCount > 0) {
    pushReason(reasons, {
      code: "shared-mock-support",
      dimension: "mockFidelity",
      impact: "positive",
      weight: 4,
      message:
        "The suite reuses repo-local shared mock support instead of rebuilding those boundaries inline.",
    });
  }

  if (signals.passthroughModuleMockCount > 0) {
    pushReason(reasons, {
      code: "passthrough-module-mock",
      dimension: "mockFidelity",
      impact: "positive",
      weight: 2,
      message:
        "Module mocks preserve upstream contract shape by spreading importOriginal() output before local overrides.",
    });
  }

  if (
    signals.passthroughModuleMockCount === 0 &&
    FULL_MODULE_MOCK_REGEX.test(code)
  ) {
    pushReason(reasons, {
      code: "module-mock-replaces-exports",
      dimension: "mockFidelity",
      impact: "negative",
      weight: 2,
      message:
        "A package mock replaces its exports without preserving the existing module contract.",
      severity: "advisory",
    });
  }
}

function collectMaintainabilityReasons(
  signals: ExistingTestGradeSignals,
  scenarios: TestCodeAnalysis,
  reasons: ExistingTestGradeReason[]
): void {
  if (signals.beforeEachCount > 0 && signals.mockResetCount > 0) {
    pushReason(reasons, {
      code: "clean-mock-reset",
      dimension: "maintainability",
      impact: "positive",
      weight: 3,
      message:
        "The suite resets shared mock state in beforeEach, which keeps per-test behavior isolated.",
    });
  }

  if (scenarios.unverifiedScenarioCount > 0) {
    pushReason(reasons, {
      code: "unverified-scenario",
      dimension: "maintainability",
      impact: "negative",
      weight:
        16 *
        affectedShare(
          scenarios.unverifiedScenarioCount,
          scenarios.assertionBlockCount,
          0.4
        ),
      ...findingScope(
        scenarios.unverifiedScenarioCount,
        scenarios.assertionBlockCount,
        "blocks",
        scenarios.lines.unverifiedBlocks
      ),
      message: `Taro recognizes no assertion in ${scenarios.unverifiedScenarioCount} of ${scenarios.assertionBlockCount} test blocks.`,
      severity: "advisory",
    });
  }
}

function dedupeReasons(
  reasons: ExistingTestGradeReason[]
): ExistingTestGradeReason[] {
  const seen = new Set<string>();
  const deduped: ExistingTestGradeReason[] = [];

  for (const reason of reasons) {
    const key = `${reason.code}:${reason.dimension}:${reason.impact}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(reason);
  }

  return deduped;
}

function deriveBlockers(reasons: ExistingTestGradeReason[]): string[] {
  const blockers = reasons
    .filter(
      (reason) =>
        reason.impact === "negative" &&
        (reason.severity === "blocker" || reason.weight >= 8)
    )
    .map((reason) => reason.message);

  return [...new Set(blockers)].slice(0, 3);
}

export function gradeExistingTest(
  code: string,
  analysis: TestCodeAnalysis = analyzeTestCode(code)
): ExistingTestGradeResult {
  const signals = collectSignals(code, analysis);
  const repoIssues = detectRepoContractIssues(code);
  const reasons: ExistingTestGradeReason[] = [];
  collectRobustnessReasons(code, signals, analysis, reasons);
  collectReadabilityReasons(signals, reasons);
  collectAssertionReasons(signals, analysis, reasons);
  collectMockReasons(code, signals, reasons);
  collectMaintainabilityReasons(signals, analysis, reasons);
  for (const issue of repoIssues) {
    const config = ISSUE_REASON_CONFIG[issue.code];
    if (config) {
      pushReason(reasons, {
        ...config,
        ...issue.scope,
        weight:
          config.weight *
          (issue.scope
            ? affectedShare(issue.scope.affected, issue.scope.total)
            : 1),
        code: issue.code,
        impact: "negative",
        message: formatRepoContractReason(issue),
      });
    }
  }
  const { dimensions, reasons: dedupedReasons } = applyDeductions(
    dedupeReasons(reasons),
    GRADING_CAPS
  );
  const total = clamp(
    dimensions.robustness +
      dimensions.readability +
      dimensions.assertionStrength +
      dimensions.mockFidelity +
      dimensions.maintainability,
    100
  );
  const blockers = deriveBlockers(dedupedReasons);
  const grade = toGrade(total);

  return {
    total,
    grade,
    dimensions,
    signals,
    reasons: dedupedReasons,
    blockers,
    requiresReview: dedupedReasons.some(
      (reason) => reason.impact === "negative" && reason.severity === "blocker"
    ),
  };
}

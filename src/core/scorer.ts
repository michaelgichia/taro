import * as babelParser from "@babel/parser";
import * as t from "@babel/types";

import {
  getCalleeName,
  getExpectMatcher,
  getJsxName,
  getStringLiteralValue,
  walkBabelAst as walk,
} from "#core/babel-utils.ts";
import { analyzeBoundaryIsolation } from "#core/boundary-intelligence.ts";
import {
  addLine,
  type FindingScope,
  findingScope,
  matchingLines,
} from "#core/finding-scope.ts";
import { isRepoOwnedImportPath } from "#core/import-path-utils.ts";
import { preservesMockExports } from "#core/module-mock-evidence.ts";
import {
  getSupportedTestingLibraryQueryFamily,
  isTestIdQueryMethod,
} from "#core/query-policy.ts";
import { isExactRejectionAssertion } from "#core/rejection-evidence.ts";
import {
  detectRepoContractIssues,
  formatRepoContractReason,
} from "#core/repo-contracts.ts";
import {
  affectedShare,
  applyDeductions,
  GENERATION_CAPS,
} from "#core/rubric.ts";
import {
  clampScore,
  IMPLEMENTATION_DETAIL_ASSERTION_REGEX,
  toGrade,
} from "#core/score-utils.ts";
import type { QueryResult } from "#types/recording.ts";
import type {
  ComponentScoreContext,
  GenerationScoreResult,
  HighSignalBranchHint,
  MarkerCoverageTotals,
  MarkerQualityGateState,
  MarkerReviewDiagnostics,
  ScoreDimensions,
  ScoreGeneratedTestOptions,
  ScoreImportReference,
  ScoreReason,
  ScoreSignals,
} from "#types/score.ts";

const QUERY_WEIGHTS: Record<string, number> = {
  ByRole: 1.0,
  ByLabelText: 0.8,
  ByPlaceholderText: 0.7,
  ByText: 0.6,
  ByAltText: 0.6,
  ByTitle: 0.5,
  ByDisplayValue: 0.5,
  ByTestId: 0.2,
};

const STRONG_ASSERTION_MATCHERS = new Set([
  "toHaveValue",
  "toBeChecked",
  "toHaveTextContent",
  "toHaveAttribute",
  "toHaveAccessibleName",
  "toHaveDisplayValue",
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
]);
const MOCK_CALL_COUNT_MATCHERS = new Set([
  "toHaveBeenCalled",
  "toHaveBeenCalledTimes",
  "toHaveBeenCalledOnce",
]);
const PRESENCE_ASSERTION_MATCHERS = new Set(["toBeInTheDocument"]);
const VISIBILITY_ASSERTION_MATCHERS = new Set(["toBeVisible"]);
const QUERY_CHECKPOINT_REGEX = /taro-query-checkpoint:/g;
const ROLE_QUERY_REGEX = /\b(?:get|query|find)(?:All)?ByRole\s*\(/g;
const TEST_ID_QUERY_REGEX = /\b(?:get|query|find)(?:All)?ByTestId\s*\(/g;
const RTL_QUERY_REGEX =
  /\b(?:get|query|find)(?:All)?By(?:Role|LabelText|PlaceholderText|Text|AltText|Title|DisplayValue|TestId)\s*\(/g;
const LAYOUT_QUERY_REGEX = /\bquerySelector(?:All)?\s*\(|\.closest\s*\(/g;
const BOUNDARY_WARNING_REGEX = /taro-boundary-warning:/g;
const TEST_BLOCK_REGEX = /\b(?:it|test)\s*\(/g;
const FIRE_EVENT_REGEX = /\bfireEvent(?:\.\w+)?\s*\(/g;
const USER_EVENT_ACTIONS = new Set([
  "clear",
  "click",
  "copy",
  "cut",
  "dblClick",
  "deselectOptions",
  "hover",
  "keyboard",
  "paste",
  "pointer",
  "selectOptions",
  "tab",
  "tripleClick",
  "type",
  "unhover",
  "upload",
]);
const USER_EVENT_REGEX =
  /\b(?:user|userEvent)\.(?:clear|click|copy|cut|dblClick|deselectOptions|hover|keyboard|paste|pointer|selectOptions|tab|tripleClick|type|unhover|upload)\s*\(/g;
const TEST_MODIFIERS = new Set([
  "concurrent",
  "each",
  "fails",
  "only",
  "runIf",
  "sequential",
  "skip",
  "skipIf",
  "todo",
]);

interface TestBlockMetrics {
  line?: number;
  implementationDetailLines: number[];
  expectCallCount: number;
  genericMockCallCount: number;
  positiveMockCallCount: number;
  strongAssertionCount: number;
  presenceAssertionCount: number;
  visibilityAssertionCount: number;
  staticRenderAssertionCount: number;
  implementationDetailAssertionCount: number;
  inlineRenderSignatures: string[];
}

interface DescribeBlockMetrics {
  title: string | null;
  bodyText: string;
}

export interface ScenarioAssertions {
  assertionBlockCount: number;
  genericMockOnlyTestCount: number;
  unverifiedScenarioCount: number;
  hasRecognizedAssertion: boolean;
}

export interface TestCodeAnalysis extends ScenarioAssertions {
  lines: Record<
    | "layoutQueries"
    | "testIdQueries"
    | "fireEvents"
    | "implementationAssertions"
    | "weakBlocks"
    | "visibilityBlocks"
    | "staticRenderBlocks"
    | "unverifiedBlocks"
    | "genericMockBlocks"
    | "inlineFixtureBlocks",
    number[]
  >;
  describeCount: number;
  itCount: number;
  roleQueryCountFromCode: number;
  testIdQueryCountFromCode: number;
  queryCount: number;
  layoutQueryCount: number;
  assertionCount: number;
  visibilityOnlyTestCount: number;
  presenceOnlyTestCount: number;
  weakOnlyTestCount: number;
  staticRenderTestCount: number;
  strongAssertionCount: number;
  presenceAssertionCount: number;
  visibilityAssertionCount: number;
  implementationDetailAssertionCount: number;
  fireEventCount: number;
  interactionCount: number;
  inlineFixtureBlockCount: number;
  hasBasePropsConstant: boolean;
  hasOverrideRenderHelper: boolean;
  duplicatedInlineRenderCount: number;
  mockTargets: Set<string>;
  passthroughModuleMockCount: number;
  replacementModuleMockCount: number;
  hasStandaloneUtilityDescribe: boolean;
}

interface NormalizedComponentScoreContext {
  componentDisplayName?: string;
  componentConditionalCount: number;
  componentEventHandlerCount: number;
  componentImportReferences: ScoreImportReference[];
  exportedUtilityNames: string[];
  dynamicImportTargets: string[];
  highSignalBranchHints: HighSignalBranchHint[];
}

interface BranchCoverageSignal {
  minimumExpectedTestCount: number;
  ratio: number;
  lowCoverage: boolean;
  partialCoverage: boolean;
}

interface MockCompletenessResult {
  missingMockCount: number;
  reasons: ScoreReason[];
}

type BoundaryIssue = ReturnType<typeof analyzeBoundaryIsolation>[number];
const BOUNDARY_REASON_CODES: Record<BoundaryIssue["kind"], string> = {
  "leaf-render-boundary": "leaf-render-boundary",
  "inline-hook-mock": "inline-hook-mock",
  "helper-embedded-assertion": "helper-assertion",
  "protected-ui-boundary-mock": "protected-ui-boundary-mock",
  "positional-control-selection": "positional-role-query",
};

const REPO_CONTRACT_REASON_CONFIG: Record<
  ReturnType<typeof detectRepoContractIssues>[number]["code"],
  {
    dimension: keyof ScoreDimensions;
    weight: number;
    severity?: "advisory" | "blocker";
  }
> = {
  "helper-assertion": {
    dimension: "testStructure",
    weight: 16,
    severity: "advisory",
  },
  "query-to-be-defined": {
    dimension: "assertionSpecificity",
    weight: 14,
    severity: "advisory",
  },
  "loose-payload": {
    dimension: "assertionSpecificity",
    weight: 40,
    severity: "advisory",
  },
  "shared-mutable-mock-state": {
    dimension: "boundaryIsolation",
    weight: 16,
    severity: "advisory",
  },
  "split-async-mock-assertions": {
    dimension: "assertionSpecificity",
    weight: 12,
    severity: "advisory",
  },
  "manual-dom-repair": {
    dimension: "boundaryIsolation",
    weight: 12,
    severity: "advisory",
  },
  "regex-text-matcher": {
    dimension: "queryQuality",
    weight: 64,
    severity: "advisory",
  },
  "mixed-reset-boundary": {
    dimension: "boundaryIsolation",
    weight: 10,
    severity: "advisory",
  },
  "generic-component-contract": {
    dimension: "testStructure",
    weight: 18,
    severity: "advisory",
  },
  "incomplete-asset-mock": {
    dimension: "boundaryIsolation",
    weight: 12,
    severity: "advisory",
  },
  "component-mock-reimplementation": {
    dimension: "boundaryIsolation",
    weight: 25,
    severity: "blocker",
  },
  "dynamic-prop-shape-dispatcher": {
    dimension: "boundaryIsolation",
    weight: 18,
    severity: "blocker",
  },
  "duplicate-const-source": {
    dimension: "testStructure",
    weight: 16,
    severity: "blocker",
  },
  "overloaded-hoisted-state": {
    dimension: "boundaryIsolation",
    weight: 12,
    severity: "advisory",
  },
};

function countMatches(input: string, pattern: RegExp): number {
  return input.match(pattern)?.length ?? 0;
}

function normalizeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.round(value));
}

function parseCode(code: string): t.File | null {
  try {
    return babelParser.parse(code, {
      plugins: [
        "jsx",
        "typescript",
        "classProperties",
        "classPrivateProperties",
        "classPrivateMethods",
        "topLevelAwait",
      ],
      sourceType: "unambiguous",
    });
  } catch {
    return null;
  }
}

function isTestBlockCallee(callee: t.Node): boolean {
  const name = getCalleeName(callee) ?? "";
  if (name === "it" || name === "test") return true;
  if (t.isCallExpression(callee)) return isTestBlockCallee(callee.callee);
  if (t.isTaggedTemplateExpression(callee))
    return isTestBlockCallee(callee.tag);
  return (
    t.isMemberExpression(callee) &&
    TEST_MODIFIERS.has(name) &&
    isTestBlockCallee(callee.object)
  );
}

function isDescribeCall(node: t.CallExpression): boolean {
  return getCalleeName(node.callee) === "describe";
}

function isFireEventCall(node: t.CallExpression): boolean {
  if (t.isIdentifier(node.callee, { name: "fireEvent" })) {
    return true;
  }

  return (
    t.isMemberExpression(node.callee) &&
    t.isIdentifier(node.callee.object, { name: "fireEvent" })
  );
}

function getMockTarget(node: t.CallExpression): string | null {
  const callee = node.callee;
  if (
    t.isMemberExpression(callee) &&
    t.isIdentifier(callee.object) &&
    ["vi", "jest"].includes(callee.object.name) &&
    t.isIdentifier(callee.property, { name: "mock" })
  ) {
    return getStringLiteralValue(node.arguments[0] ?? null);
  }

  return null;
}

function getCallbackFunction(
  node: t.CallExpression
): t.FunctionExpression | t.ArrowFunctionExpression | null {
  const callback = node.arguments.find((argument) => {
    return (
      t.isFunctionExpression(argument) || t.isArrowFunctionExpression(argument)
    );
  });

  return callback &&
    (t.isFunctionExpression(callback) || t.isArrowFunctionExpression(callback))
    ? callback
    : null;
}

function hasPartialTypeAnnotation(
  typeAnnotation?: t.Noop | t.TSTypeAnnotation | t.TypeAnnotation | null
): boolean {
  if (!typeAnnotation || !t.isTSTypeAnnotation(typeAnnotation)) {
    return false;
  }

  return (
    t.isTSTypeReference(typeAnnotation.typeAnnotation) &&
    t.isIdentifier(typeAnnotation.typeAnnotation.typeName, { name: "Partial" })
  );
}

function getOverrideParamName(
  param: t.Function["params"][number]
): string | null {
  if (t.isIdentifier(param) && hasPartialTypeAnnotation(param.typeAnnotation)) {
    return param.name;
  }

  if (
    t.isAssignmentPattern(param) &&
    t.isIdentifier(param.left) &&
    hasPartialTypeAnnotation(param.left.typeAnnotation)
  ) {
    return param.left.name;
  }

  return null;
}

function functionHasOverrideRenderHelper(
  node: t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression
): boolean {
  const overrideParamNames = new Set(
    node.params
      .map((param) => getOverrideParamName(param))
      .filter((name): name is string => Boolean(name))
  );
  if (overrideParamNames.size === 0) {
    return false;
  }

  let hasSpreadMerge = false;
  walk(t.isBlockStatement(node.body) ? node.body : node.body, (candidate) => {
    if (
      t.isJSXSpreadAttribute(candidate) &&
      t.isIdentifier(candidate.argument) &&
      overrideParamNames.has(candidate.argument.name)
    ) {
      hasSpreadMerge = true;
      return;
    }

    if (
      t.isSpreadElement(candidate) &&
      t.isIdentifier(candidate.argument) &&
      overrideParamNames.has(candidate.argument.name)
    ) {
      hasSpreadMerge = true;
    }
  });

  return hasSpreadMerge;
}

function getInlineRenderPropsSignature(
  node: t.CallExpression,
  code: string,
  componentDisplayName?: string
): string | null {
  if (getCalleeName(node.callee) !== "render") {
    return null;
  }

  const [firstArg] = node.arguments;
  if (!t.isJSXElement(firstArg)) {
    return null;
  }

  const elementName = getJsxName(firstArg.openingElement.name);
  if (!elementName) {
    return null;
  }

  if (componentDisplayName && elementName !== componentDisplayName) {
    return null;
  }

  if (!componentDisplayName && !/^[A-Z]/u.test(elementName)) {
    return null;
  }

  const fragments = firstArg.openingElement.attributes.flatMap((attribute) => {
    if (t.isJSXSpreadAttribute(attribute)) {
      return [];
    }

    if (attribute.start == null || attribute.end == null) {
      return [];
    }

    return [code.slice(attribute.start, attribute.end).trim()];
  });

  return fragments.length > 0 ? fragments.sort().join(" ") : null;
}

function unwrapAssertionSubject(node: t.Node | undefined): t.Node | undefined {
  if (t.isAwaitExpression(node)) return unwrapAssertionSubject(node.argument);
  if (
    t.isTSNonNullExpression(node) ||
    t.isTSAsExpression(node) ||
    t.isTSTypeAssertion(node) ||
    t.isTSSatisfiesExpression(node)
  )
    return unwrapAssertionSubject(node.expression);
  if (
    t.isMemberExpression(node) &&
    node.computed &&
    t.isNumericLiteral(node.property)
  )
    return unwrapAssertionSubject(node.object);
  return node;
}

function usesDomTraversal(node: t.Node | undefined): boolean {
  if (t.isIdentifier(node))
    return node.name === "container" || node.name === "baseElement";
  if (t.isMemberExpression(node)) {
    const property = getCalleeName(node);
    return (
      property === "container" ||
      property === "baseElement" ||
      usesDomTraversal(node.object)
    );
  }
  if (!t.isCallExpression(node)) return false;
  const method = getCalleeName(node.callee);
  return (
    method === "closest" ||
    method === "querySelector" ||
    method === "querySelectorAll" ||
    (method === "within" && usesDomTraversal(node.arguments[0])) ||
    (t.isMemberExpression(node.callee) && usesDomTraversal(node.callee.object))
  );
}

function getQueryOption(options: t.Node | undefined, key: string) {
  if (!t.isObjectExpression(options)) return undefined;
  const option = options.properties.find(
    (property) =>
      t.isObjectProperty(property) &&
      !property.computed &&
      (t.isIdentifier(property.key, { name: key }) ||
        t.isStringLiteral(property.key, { value: key }))
  );
  return t.isObjectProperty(option) ? option.value : undefined;
}

function assertsExactQueryContent(subject: t.Node | undefined): boolean {
  const query = unwrapAssertionSubject(subject);
  if (!t.isCallExpression(query) || usesDomTraversal(query)) return false;
  const family = getSupportedTestingLibraryQueryFamily(
    getCalleeName(query.callee)
  );
  const [content, options] = query.arguments;
  if (family === "ByRole")
    return t.isStringLiteral(getQueryOption(options, "name"));
  if (t.isBooleanLiteral(getQueryOption(options, "exact"), { value: false }))
    return false;
  if (family === "ByText")
    return t.isStringLiteral(content) || t.isTemplateLiteral(content);
  return (
    (family === "ByLabelText" ||
      family === "ByDisplayValue" ||
      family === "ByTitle" ||
      family === "ByAltText") &&
    t.isStringLiteral(content)
  );
}

type TestCallback = t.FunctionExpression | t.ArrowFunctionExpression;
type DeclaredHelper = t.FunctionDeclaration | TestCallback;

function getDeclaredHelper(node: t.Node): [string, DeclaredHelper] | undefined {
  if (t.isFunctionDeclaration(node) && node.id) return [node.id.name, node];
  if (
    t.isVariableDeclarator(node) &&
    t.isIdentifier(node.id) &&
    (t.isFunctionExpression(node.init) ||
      t.isArrowFunctionExpression(node.init))
  )
    return [node.id.name, node.init];
  return undefined;
}

function createAwaitedStepDetector(
  waitMethods: ReadonlySet<string>,
  helpers: ReadonlyMap<string, DeclaredHelper | null>
): (node: t.Node | undefined) => boolean {
  const cache = new Map<string, boolean>();
  const activeHelpers = new Set<string>();

  function isAwaitedStep(node: t.Node | undefined): boolean {
    const call = unwrapAssertionSubject(node);
    if (!t.isCallExpression(call)) return false;
    const name = getCalleeName(call.callee) ?? "";
    if (
      waitMethods.has(name) ||
      (name.startsWith("find") && getSupportedTestingLibraryQueryFamily(name))
    )
      return true;
    if (
      t.isMemberExpression(call.callee) &&
      t.isIdentifier(call.callee.object, { name: "Promise" }) &&
      ["all", "allSettled", "race", "any"].includes(name)
    ) {
      return call.arguments.some(
        (argument) =>
          t.isArrayExpression(argument) &&
          argument.elements.some((item) => isAwaitedStep(item ?? undefined))
      );
    }
    if (!t.isIdentifier(call.callee) || activeHelpers.has(name)) return false;
    const saved = cache.get(name);
    if (saved !== undefined) return saved;
    const helper = helpers.get(name);
    if (!helper) return false;

    activeHelpers.add(name);
    let hasStep = isAwaitedStep(helper.body);
    let deferredUntil = -1;
    walk(helper.body, (candidate) => {
      if (hasStep || (candidate.start ?? 0) < deferredUntil) return;
      const nested = getDeclaredHelper(candidate);
      if (nested) {
        deferredUntil = nested[1].end ?? deferredUntil;
        return;
      }
      if (t.isAwaitExpression(candidate) || t.isReturnStatement(candidate))
        hasStep = isAwaitedStep(candidate.argument ?? undefined);
    });
    activeHelpers.delete(name);
    cache.set(name, hasStep);
    return hasStep;
  }

  return isAwaitedStep;
}

interface OutcomeSteps {
  isAwaitedStep: (node: t.Node | undefined) => boolean;
  isInteraction: (call: t.CallExpression) => boolean;
}

function collectTestBlockMetrics(
  callback: TestCallback,
  code: string,
  steps: OutcomeSteps,
  componentDisplayName?: string,
  line?: number
): TestBlockMetrics {
  const metrics: TestBlockMetrics = {
    line,
    implementationDetailLines: [],
    expectCallCount: 0,
    genericMockCallCount: 0,
    positiveMockCallCount: 0,
    strongAssertionCount: 0,
    presenceAssertionCount: 0,
    visibilityAssertionCount: 0,
    staticRenderAssertionCount: 0,
    implementationDetailAssertionCount: 0,
    inlineRenderSignatures: [],
  };
  const exactPresencePositions: number[] = [];
  let firstOutcomeStep = Infinity;
  let deferredUntil = -1;
  const awaitedOrReturned = new Set<t.Node>([callback.body]);

  walk(callback.body, (candidate) => {
    const position = candidate.start ?? Infinity;
    const declaration = getDeclaredHelper(candidate);
    if (declaration)
      deferredUntil = Math.max(deferredUntil, declaration[1].end ?? -1);
    if (
      position >= deferredUntil &&
      position < firstOutcomeStep &&
      ((t.isAwaitExpression(candidate) &&
        steps.isAwaitedStep(candidate.argument)) ||
        (t.isCallExpression(candidate) && steps.isInteraction(candidate)))
    ) {
      firstOutcomeStep = position;
    }
    if (
      position >= deferredUntil &&
      (t.isAwaitExpression(candidate) || t.isReturnStatement(candidate)) &&
      candidate.argument
    ) {
      awaitedOrReturned.add(candidate.argument);
    }
    if (!t.isCallExpression(candidate)) {
      return;
    }

    if (t.isIdentifier(candidate.callee, { name: "expect" })) {
      metrics.expectCallCount += 1;
    }
    const signature = getInlineRenderPropsSignature(
      candidate,
      code,
      componentDisplayName
    );
    if (signature) metrics.inlineRenderSignatures.push(signature);

    const matcher = getExpectMatcher(candidate);
    if (!matcher) {
      return;
    }
    const { name: matcherName, negated, subject } = matcher;

    if (
      matcherName === "toHaveClass" ||
      matcherName === "toHaveStyle" ||
      (matcherName === "toHaveAttribute" &&
        getStringLiteralValue(candidate.arguments[0]) === "class")
    ) {
      metrics.implementationDetailAssertionCount += 1;
      addLine(metrics.implementationDetailLines, candidate.loc?.start.line);
      return;
    }

    if (
      STRONG_ASSERTION_MATCHERS.has(matcherName) ||
      (position >= deferredUntil &&
        isExactRejectionAssertion(candidate, awaitedOrReturned.has(candidate)))
    ) {
      metrics.strongAssertionCount += 1;
      return;
    }

    if (MOCK_CALL_COUNT_MATCHERS.has(matcherName)) {
      if (negated) {
        metrics.strongAssertionCount += 1;
      } else {
        metrics.positiveMockCallCount += 1;
        if (matcherName !== "toHaveBeenCalledOnce")
          metrics.genericMockCallCount += 1;
      }
      return;
    }

    const presence = PRESENCE_ASSERTION_MATCHERS.has(matcherName);
    const visibility = VISIBILITY_ASSERTION_MATCHERS.has(matcherName);
    if (presence || visibility) {
      if (presence) metrics.presenceAssertionCount += 1;
      if (visibility) metrics.visibilityAssertionCount += 1;
      if (assertsExactQueryContent(subject)) {
        if (negated) metrics.strongAssertionCount += 1;
        else exactPresencePositions.push(candidate.end ?? position);
      }
    }
  });

  for (const position of exactPresencePositions) {
    if (firstOutcomeStep < position) metrics.strongAssertionCount += 1;
    else metrics.staticRenderAssertionCount += 1;
  }
  return metrics;
}

function collectFallbackMockTargets(code: string): Set<string> {
  const targets = new Set<string>();
  const regex = /(?:vi|jest)\.mock\s*\(\s*['"]([^'"]+)['"]/g;
  for (const match of code.matchAll(regex)) {
    if (match[1]) {
      targets.add(match[1]);
    }
  }
  return targets;
}

function collectDescribeBlocks(
  code: string,
  blocks: DescribeBlockMetrics[],
  exportedUtilityNames: string[],
  componentDisplayName?: string
): boolean {
  if (exportedUtilityNames.length === 0) {
    return false;
  }

  return blocks.some((block) => {
    const normalizedTitle = block.title?.trim().toLowerCase() ?? null;
    const isComponentDescribe =
      componentDisplayName != null &&
      normalizedTitle === componentDisplayName.trim().toLowerCase();
    if (isComponentDescribe) {
      return false;
    }

    return exportedUtilityNames.some((utilityName) => {
      const utilityPattern = new RegExp(`\\b${utilityName}\\b`, "u");
      return (
        (block.title != null && utilityPattern.test(block.title)) ||
        utilityPattern.test(block.bodyText)
      );
    });
  });
}

export function analyzeTestCode(
  code: string,
  componentContext: Pick<
    ComponentScoreContext,
    "componentDisplayName" | "exportedUtilityNames"
  > = {}
): TestCodeAnalysis {
  const ast = parseCode(code);
  const lines: TestCodeAnalysis["lines"] = {
    layoutQueries: [],
    testIdQueries: matchingLines(code, TEST_ID_QUERY_REGEX),
    fireEvents: [],
    implementationAssertions: [],
    weakBlocks: [],
    visibilityBlocks: [],
    staticRenderBlocks: [],
    unverifiedBlocks: [],
    genericMockBlocks: [],
    inlineFixtureBlocks: [],
  };
  if (!ast) {
    const strongAssertionCount = countMatches(
      code.replace(IMPLEMENTATION_DETAIL_ASSERTION_REGEX, ""),
      /\.(?:toHaveValue|toBeChecked|toHaveTextContent|toHaveAttribute|toHaveAccessibleName|toHaveDisplayValue|toBe|toEqual|toStrictEqual|toHaveBeen(?:Nth|Last)?CalledWith)\s*\(/g
    );
    const presenceAssertionCount = countMatches(code, /\.toBeInTheDocument\(/g);
    const visibilityAssertionCount = countMatches(code, /\.toBeVisible\(/g);
    const implementationDetailAssertionCount = countMatches(
      code,
      IMPLEMENTATION_DETAIL_ASSERTION_REGEX
    );
    const hasRecognizedAssertion =
      strongAssertionCount +
        presenceAssertionCount +
        visibilityAssertionCount +
        implementationDetailAssertionCount >
        0 || /\.toHaveBeenCalled(?:Times|Once)?\s*\(/u.test(code);
    const itCount = countMatches(code, TEST_BLOCK_REGEX);
    const fireEventCount = countMatches(code, FIRE_EVENT_REGEX);
    lines.fireEvents = matchingLines(code, FIRE_EVENT_REGEX);
    lines.layoutQueries = matchingLines(code, LAYOUT_QUERY_REGEX);
    lines.implementationAssertions = matchingLines(
      code,
      IMPLEMENTATION_DETAIL_ASSERTION_REGEX
    );
    if (!hasRecognizedAssertion)
      lines.unverifiedBlocks = matchingLines(code, TEST_BLOCK_REGEX);
    return {
      lines,
      describeCount: countMatches(code, /\bdescribe\s*\(/g),
      itCount,
      roleQueryCountFromCode: countMatches(code, ROLE_QUERY_REGEX),
      testIdQueryCountFromCode: countMatches(code, TEST_ID_QUERY_REGEX),
      queryCount: countMatches(code, RTL_QUERY_REGEX),
      layoutQueryCount: countMatches(code, LAYOUT_QUERY_REGEX),
      assertionCount: countMatches(code, /\bexpect\s*\(/g),
      strongAssertionCount,
      presenceAssertionCount,
      visibilityAssertionCount,
      implementationDetailAssertionCount,
      visibilityOnlyTestCount: 0,
      presenceOnlyTestCount: 0,
      weakOnlyTestCount: 0,
      staticRenderTestCount: 0,
      assertionBlockCount: itCount,
      genericMockOnlyTestCount: 0,
      unverifiedScenarioCount: hasRecognizedAssertion ? 0 : itCount,
      hasRecognizedAssertion,
      fireEventCount,
      interactionCount: fireEventCount + countMatches(code, USER_EVENT_REGEX),
      inlineFixtureBlockCount: 0,
      hasBasePropsConstant: /\bconst\s+BASE_PROPS\b/u.test(code),
      hasOverrideRenderHelper:
        /Partial\s*</u.test(code) && /\.\.\.overrides/u.test(code),
      duplicatedInlineRenderCount: 0,
      mockTargets: collectFallbackMockTargets(code),
      passthroughModuleMockCount: 0,
      replacementModuleMockCount: countMatches(
        code,
        /\b(?:vi|jest)\.mock\s*\(\s*["'][^."'][^"']*["']\s*,/gu
      ),
      hasStandaloneUtilityDescribe: false,
    };
  }

  const testCallbacks: { callback: TestCallback; line?: number }[] = [];
  const describeBlocks: DescribeBlockMetrics[] = [];
  const mockTargets = new Set<string>();
  let passthroughModuleMockCount = 0;
  let replacementModuleMockCount = 0;
  const userEventImports = new Set(["userEvent"]);
  const fireEventImports = new Set(["fireEvent"]);
  const waitMethods = new Set(["waitFor", "waitForElementToBeRemoved"]);
  const localHelpers = new Map<string, DeclaredHelper | null>();
  const userEventSetups = new Map<string, string>();
  const potentialUserInteractions = new Map<string, number>();
  let describeCount = 0;
  let itCount = 0;
  let fireEventCount = 0;
  let queryCount = 0;
  let layoutQueryCount = 0;
  let assertionCount = 0;
  let hasBasePropsConstant = false;
  let hasOverrideRenderHelper = false;

  walk(ast, (candidate) => {
    if (
      t.isImportDeclaration(candidate) &&
      candidate.source.value.startsWith("@testing-library/")
    ) {
      for (const specifier of candidate.specifiers) {
        if (candidate.source.value === "@testing-library/user-event")
          userEventImports.add(specifier.local.name);
        if (!t.isImportSpecifier(specifier)) continue;
        const imported = t.isIdentifier(specifier.imported)
          ? specifier.imported.name
          : specifier.imported.value;
        if (imported === "fireEvent")
          fireEventImports.add(specifier.local.name);
        if (imported === "waitFor" || imported === "waitForElementToBeRemoved")
          waitMethods.add(specifier.local.name);
      }
    }
    const helper = getDeclaredHelper(candidate);
    if (helper)
      localHelpers.set(
        helper[0],
        localHelpers.has(helper[0]) ? null : helper[1]
      );
    if (
      t.isVariableDeclarator(candidate) &&
      t.isIdentifier(candidate.id) &&
      t.isCallExpression(candidate.init)
    ) {
      const { callee } = candidate.init;
      if (
        t.isMemberExpression(callee) &&
        t.isIdentifier(callee.object) &&
        getCalleeName(callee) === "setup"
      ) {
        userEventSetups.set(candidate.id.name, callee.object.name);
      }
    }
    if (
      t.isVariableDeclarator(candidate) &&
      t.isIdentifier(candidate.id, { name: "BASE_PROPS" })
    ) {
      hasBasePropsConstant = true;
    }

    if (
      !hasOverrideRenderHelper &&
      ((t.isFunctionDeclaration(candidate) && candidate.id?.name) ||
        t.isFunctionExpression(candidate) ||
        t.isArrowFunctionExpression(candidate))
    ) {
      hasOverrideRenderHelper = functionHasOverrideRenderHelper(candidate);
    }

    if (!t.isCallExpression(candidate)) {
      return;
    }

    if (isDescribeCall(candidate)) {
      describeCount += 1;
      const callback = getCallbackFunction(candidate);
      describeBlocks.push({
        title: getStringLiteralValue(candidate.arguments[0] ?? null),
        bodyText:
          callback?.body.start != null && callback.body.end != null
            ? code.slice(callback.body.start, callback.body.end)
            : "",
      });
      return;
    }

    if (isTestBlockCallee(candidate.callee)) {
      const callback = getCallbackFunction(candidate);
      if (callback) {
        itCount += 1;
        testCallbacks.push({ callback, line: candidate.loc?.start.line });
      }
      return;
    }

    if (isFireEventCall(candidate)) {
      fireEventCount += 1;
      addLine(lines.fireEvents, candidate.loc?.start.line);
    }

    const name = getCalleeName(candidate.callee) ?? "";
    if (getSupportedTestingLibraryQueryFamily(name)) queryCount += 1;
    if (
      name === "querySelector" ||
      name === "querySelectorAll" ||
      (name === "closest" && t.isMemberExpression(candidate.callee))
    ) {
      layoutQueryCount += 1;
      addLine(lines.layoutQueries, candidate.loc?.start.line);
    }
    if (t.isIdentifier(candidate.callee, { name: "expect" }))
      assertionCount += 1;

    if (
      USER_EVENT_ACTIONS.has(name) &&
      t.isMemberExpression(candidate.callee) &&
      t.isIdentifier(candidate.callee.object)
    ) {
      const receiver = candidate.callee.object.name;
      potentialUserInteractions.set(
        receiver,
        (potentialUserInteractions.get(receiver) ?? 0) + 1
      );
    }

    const mockTarget = getMockTarget(candidate);
    if (mockTarget) {
      mockTargets.add(mockTarget);
      if (candidate.arguments.length > 1) {
        if (preservesMockExports(candidate, mockTarget))
          passthroughModuleMockCount += 1;
        else if (!isRelativeImportPath(mockTarget))
          replacementModuleMockCount += 1;
      }
    }
  });

  const userEventReceivers = new Set([...userEventImports, "user"]);
  for (const [receiver, factory] of userEventSetups) {
    if (userEventImports.has(factory)) userEventReceivers.add(receiver);
  }
  let interactionCount = fireEventCount;
  for (const receiver of userEventReceivers) {
    interactionCount += potentialUserInteractions.get(receiver) ?? 0;
  }

  const outcomeSteps: OutcomeSteps = {
    isAwaitedStep: createAwaitedStepDetector(waitMethods, localHelpers),
    isInteraction({ callee }) {
      if (t.isIdentifier(callee)) return fireEventImports.has(callee.name);
      if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.object))
        return false;
      const receiver = callee.object.name;
      return (
        fireEventImports.has(receiver) ||
        (userEventReceivers.has(receiver) &&
          USER_EVENT_ACTIONS.has(getCalleeName(callee) ?? ""))
      );
    },
  };
  const testBlocks = testCallbacks.map(({ callback, line }) =>
    collectTestBlockMetrics(
      callback,
      code,
      outcomeSteps,
      componentContext.componentDisplayName,
      line
    )
  );

  const strongAssertionCount = testBlocks.reduce(
    (total, block) => total + block.strongAssertionCount,
    0
  );
  const presenceAssertionCount = testBlocks.reduce(
    (total, block) => total + block.presenceAssertionCount,
    0
  );
  const visibilityAssertionCount = testBlocks.reduce(
    (total, block) => total + block.visibilityAssertionCount,
    0
  );
  const implementationDetailAssertionCount = testBlocks.reduce(
    (total, block) => total + block.implementationDetailAssertionCount,
    0
  );
  let unverifiedScenarioCount = 0;
  let genericMockOnlyTestCount = 0;
  let weakOnlyTestCount = 0;
  let staticRenderTestCount = 0;
  let visibilityOnlyTestCount = 0;
  let presenceOnlyTestCount = 0;
  // A block can contribute to only one of these findings.
  for (const block of testBlocks) {
    lines.implementationAssertions.push(...block.implementationDetailLines);
    if (block.inlineRenderSignatures.length)
      addLine(lines.inlineFixtureBlocks, block.line);
    const recognized =
      block.strongAssertionCount +
      block.presenceAssertionCount +
      block.visibilityAssertionCount +
      block.implementationDetailAssertionCount +
      block.positiveMockCallCount;
    if (recognized === 0) {
      unverifiedScenarioCount += 1;
      addLine(lines.unverifiedBlocks, block.line);
    } else if (block.genericMockCallCount === block.expectCallCount) {
      genericMockOnlyTestCount += 1;
      addLine(lines.genericMockBlocks, block.line);
    } else if (block.staticRenderAssertionCount === block.expectCallCount) {
      staticRenderTestCount += 1;
      addLine(lines.staticRenderBlocks, block.line);
    } else if (
      block.strongAssertionCount === 0 &&
      block.presenceAssertionCount + block.visibilityAssertionCount ===
        block.expectCallCount
    ) {
      weakOnlyTestCount += 1;
      addLine(lines.weakBlocks, block.line);
      if (block.visibilityAssertionCount === block.expectCallCount) {
        visibilityOnlyTestCount += 1;
        addLine(lines.visibilityBlocks, block.line);
      }
      if (block.presenceAssertionCount === block.expectCallCount)
        presenceOnlyTestCount += 1;
    }
  }

  return {
    lines,
    describeCount,
    itCount,
    roleQueryCountFromCode: countMatches(code, ROLE_QUERY_REGEX),
    testIdQueryCountFromCode: countMatches(code, TEST_ID_QUERY_REGEX),
    queryCount,
    layoutQueryCount,
    assertionCount,
    strongAssertionCount,
    presenceAssertionCount,
    visibilityAssertionCount,
    implementationDetailAssertionCount,
    visibilityOnlyTestCount,
    presenceOnlyTestCount,
    weakOnlyTestCount,
    staticRenderTestCount,
    assertionBlockCount: testBlocks.length,
    unverifiedScenarioCount,
    genericMockOnlyTestCount,
    hasRecognizedAssertion: unverifiedScenarioCount < testBlocks.length,
    fireEventCount,
    interactionCount,
    inlineFixtureBlockCount: testBlocks.filter(
      ({ inlineRenderSignatures }) => inlineRenderSignatures.length > 0
    ).length,
    hasBasePropsConstant,
    hasOverrideRenderHelper,
    duplicatedInlineRenderCount: new Set(
      testBlocks.flatMap(({ inlineRenderSignatures }) => inlineRenderSignatures)
    ).size,
    mockTargets,
    passthroughModuleMockCount,
    replacementModuleMockCount,
    hasStandaloneUtilityDescribe: collectDescribeBlocks(
      code,
      describeBlocks,
      componentContext.exportedUtilityNames ?? [],
      componentContext.componentDisplayName
    ),
  };
}

function normalizeComponentScoreContext(
  input?: Partial<ScoreGeneratedTestOptions> | null
): NormalizedComponentScoreContext {
  return {
    componentDisplayName:
      typeof input?.componentDisplayName === "string"
        ? input.componentDisplayName
        : undefined,
    componentConditionalCount: normalizeCount(input?.componentConditionalCount),
    componentEventHandlerCount: normalizeCount(
      input?.componentEventHandlerCount
    ),
    componentImportReferences: input?.componentImportReferences ?? [],
    exportedUtilityNames: [...new Set(input?.exportedUtilityNames ?? [])],
    dynamicImportTargets: [...new Set(input?.dynamicImportTargets ?? [])],
    highSignalBranchHints: input?.highSignalBranchHints ?? [],
  };
}

function buildBranchCoverageSignal(
  itCount: number,
  componentContext: NormalizedComponentScoreContext
): BranchCoverageSignal {
  const minimumExpectedTestCount =
    componentContext.componentConditionalCount * 2 +
    componentContext.componentEventHandlerCount +
    componentContext.exportedUtilityNames.length +
    componentContext.highSignalBranchHints.length;
  const ratio =
    minimumExpectedTestCount > 0 ? itCount / minimumExpectedTestCount : 1;

  return {
    minimumExpectedTestCount,
    ratio,
    lowCoverage: false,
    partialCoverage:
      minimumExpectedTestCount > 0 && itCount < minimumExpectedTestCount,
  };
}

function isHighSignalBranchHintCovered(
  code: string,
  hint: HighSignalBranchHint
): boolean {
  const normalizedCode = code.toLowerCase();
  const tokens = hint.coverageTokens.map((token) => token.toLowerCase());

  if (hint.family === "split-loading-flags") {
    return (
      tokens.filter((token) => normalizedCode.includes(token)).length >=
      Math.min(2, tokens.length)
    );
  }

  if (hint.family === "null-or-missing-mapped-values") {
    return /\bnull\b|\bundefined\b/u.test(code);
  }

  return tokens.some((token) => normalizedCode.includes(token));
}

function collectMissingHighSignalBranchFamilies(
  code: string,
  componentContext: NormalizedComponentScoreContext
): string[] {
  return componentContext.highSignalBranchHints
    .filter((hint) => !isHighSignalBranchHintCovered(code, hint))
    .map((hint) => hint.family);
}

function createReason(
  code: string,
  dimension: keyof ScoreDimensions,
  impact: ScoreReason["impact"],
  weight: number,
  message: string,
  severity?: ScoreReason["severity"],
  scope?: FindingScope
): ScoreReason {
  return { code, dimension, impact, weight, message, severity, ...scope };
}

function reasonPriority(reason: ScoreReason): number {
  if (reason.impact === "negative" && reason.severity === "blocker") {
    return 0;
  }

  if (reason.impact === "negative") {
    return 1;
  }

  return 2;
}

function compareReasons(left: ScoreReason, right: ScoreReason): number {
  const priorityDelta = reasonPriority(left) - reasonPriority(right);
  if (priorityDelta !== 0) {
    return priorityDelta;
  }

  if (right.weight !== left.weight) {
    return right.weight - left.weight;
  }

  return left.code.localeCompare(right.code);
}

function analyzeMockCompleteness(params: {
  componentImportReferences: ScoreImportReference[];
  dynamicImportTargets: string[];
  mockTargets: Set<string>;
}): MockCompletenessResult {
  const reasons: ScoreReason[] = [];
  let missingMockCount = 0;

  for (const reference of params.componentImportReferences) {
    if (
      reference.guardrailReason ||
      reference.explicitKeepReal ||
      hasMockTargetCoverage(reference.target, params.mockTargets)
    ) {
      continue;
    }

    if (reference.target === "next/dynamic") {
      const hasDynamicModuleCoverage =
        params.dynamicImportTargets.length > 0 &&
        params.dynamicImportTargets.every((target) =>
          hasMockTargetCoverage(target, params.mockTargets)
        );
      if (hasDynamicModuleCoverage) {
        continue;
      }
      missingMockCount += 1;

      reasons.push(
        createReason(
          "missing-dynamic-mock",
          "boundaryIsolation",
          "negative",
          15,
          params.dynamicImportTargets.length > 0
            ? `The test needs coverage for all modules behind "${reference.target}" (${params.dynamicImportTargets.join(", ")}).`
            : `The test needs a mock for dynamic import boundary "${reference.target}" used by the component.`,
          "blocker"
        )
      );
      continue;
    }

    if (
      reference.target.startsWith("next/") ||
      ["router", "auth", "data-module"].includes(reference.kind)
    ) {
      missingMockCount += 1;

      reasons.push(
        createReason(
          "missing-framework-mock",
          "boundaryIsolation",
          "negative",
          20,
          `The test needs a mock for runtime boundary "${reference.target}" used by the component.`,
          "blocker"
        )
      );
      continue;
    }

    if (reference.kind === "asset") {
      missingMockCount += 1;

      reasons.push(
        createReason(
          "missing-asset-mock",
          "boundaryIsolation",
          "negative",
          12,
          `The test needs a mock for asset "${reference.target}" imported by the component.`,
          "blocker"
        )
      );
      continue;
    }

    if (reference.kind === "hook" && isRepoOwnedImportPath(reference.target)) {
      missingMockCount += 1;

      reasons.push(
        createReason(
          "missing-hook-mock",
          "boundaryIsolation",
          "negative",
          10,
          `The test needs a mock for internal hook "${reference.target}" used by the component.`,
          "advisory"
        )
      );
      continue;
    }

    if (
      reference.kind === "helper" &&
      isRepoOwnedImportPath(reference.target) &&
      !isRelativeImportPath(reference.target)
    ) {
      missingMockCount += 1;

      reasons.push(
        createReason(
          "missing-helper-mock",
          "boundaryIsolation",
          "negative",
          8,
          `The test needs a mock for internal helper "${reference.target}" used by the component.`,
          "advisory"
        )
      );
      continue;
    }
  }

  return { missingMockCount, reasons };
}

function normalizeMockTarget(target: string): string {
  return target
    .replace(/\\/g, "/")
    .replace(/^\.{1,2}\//u, "")
    .replace(/\.[cm]?[jt]sx?$/u, "");
}

function isRelativeImportPath(target: string): boolean {
  return target.startsWith("./") || target.startsWith("../");
}

function hasMockTargetCoverage(
  target: string,
  mockTargets: Set<string>
): boolean {
  if (mockTargets.has(target)) {
    return true;
  }

  const normalizedTarget = normalizeMockTarget(target);

  return [...mockTargets].some((mockTarget) => {
    const normalizedMockTarget = normalizeMockTarget(mockTarget);

    return normalizedMockTarget === normalizedTarget;
  });
}

export function calculateStructureScore(
  code: string,
  input?: Partial<ScoreGeneratedTestOptions>
): number {
  return scoreGeneratedTest(code, input).dimensions.testStructure;
}

function collectSignals(params: {
  code: string;
  queryResults: QueryResult[];
  boundaryIssueCount: number;
  analysis: TestCodeAnalysis;
  branchCoverage: BranchCoverageSignal;
  missingMockCount: number;
}): ScoreSignals {
  const {
    code,
    queryResults,
    boundaryIssueCount,
    analysis,
    branchCoverage,
    missingMockCount,
  } = params;
  return {
    queryCheckpointCount: countMatches(code, QUERY_CHECKPOINT_REGEX),
    roleQueryCount:
      queryResults.filter(
        (queryResult) =>
          getSupportedTestingLibraryQueryFamily(queryResult.method) === "ByRole"
      ).length + analysis.roleQueryCountFromCode,
    testIdQueryCount:
      queryResults.filter((queryResult) =>
        isTestIdQueryMethod(queryResult.method)
      ).length + analysis.testIdQueryCountFromCode,
    strongAssertionCount: analysis.strongAssertionCount,
    presenceAssertionCount: analysis.presenceAssertionCount,
    visibilityAssertionCount: analysis.visibilityAssertionCount,
    visibilityOnlyTestCount: analysis.visibilityOnlyTestCount,
    presenceOnlyTestCount: analysis.presenceOnlyTestCount,
    boundaryWarningCount: countMatches(code, BOUNDARY_WARNING_REGEX),
    boundaryIssueCount,
    placeholderRenderTarget: code.includes("render(<App />)"),
    multipleTestBlocks: analysis.itCount > 1,
    minimumExpectedTestCount: branchCoverage.minimumExpectedTestCount,
    branchCoverageRatio: branchCoverage.ratio,
    missingMockCount,
    fireEventCount: analysis.fireEventCount,
    hasBasePropsConstant: analysis.hasBasePropsConstant,
    hasOverrideRenderHelper: analysis.hasOverrideRenderHelper,
    duplicatedInlineRenderCount: analysis.duplicatedInlineRenderCount,
    hasStandaloneUtilityDescribe: analysis.hasStandaloneUtilityDescribe,
  };
}

function collectReasons(params: {
  code: string;
  signals: ScoreSignals;
  analysis: TestCodeAnalysis;
  boundaryIssues: BoundaryIssue[];
  markerCoverage: MarkerCoverageTotals;
  markerQualityGate: MarkerQualityGateState;
  markerDiagnostics: MarkerReviewDiagnostics;
  repoContractIssues: ReturnType<typeof detectRepoContractIssues>;
  branchCoverage: BranchCoverageSignal;
  componentContext: NormalizedComponentScoreContext;
  mockCompleteness: MockCompletenessResult;
  queryEvidencePolicy: "recording-aware" | "code-only";
  queryResults: QueryResult[];
}): ScoreReason[] {
  const {
    code,
    signals,
    analysis,
    boundaryIssues,
    markerCoverage,
    markerQualityGate,
    markerDiagnostics,
    repoContractIssues,
    branchCoverage,
    componentContext,
    mockCompleteness,
    queryEvidencePolicy,
    queryResults,
  } = params;

  const reasons: ScoreReason[] = [];

  if (queryEvidencePolicy === "code-only" && queryResults.length === 0) {
    reasons.push(
      createReason(
        "code-only-query-scoring",
        "queryQuality",
        "neutral",
        0,
        "Recorder query evidence is unavailable, so query quality was derived from code-only heuristics.",
        "info"
      )
    );
  }

  if (signals.queryCheckpointCount > 0) {
    reasons.push(
      createReason(
        "query-checkpoints",
        "queryQuality",
        "negative",
        Math.min(40, signals.queryCheckpointCount * 3),
        `${signals.queryCheckpointCount} unresolved query checkpoint(s) remain, so query quality is still draft-grade.`,
        "blocker"
      )
    );
  }

  if (signals.testIdQueryCount > 0) {
    const queryCount =
      analysis.queryCount + analysis.layoutQueryCount + queryResults.length;
    reasons.push(
      createReason(
        "test-id-queries",
        "queryQuality",
        "negative",
        15 * affectedShare(signals.testIdQueryCount, queryCount),
        `${signals.testIdQueryCount} of ${queryCount} queries use test IDs.`,
        "advisory",
        findingScope(
          signals.testIdQueryCount,
          queryCount,
          "queries",
          analysis.lines.testIdQueries
        )
      )
    );
  }

  if (queryResults.length > 0) {
    const weights = queryResults.map((query) => {
      const family = getSupportedTestingLibraryQueryFamily(query.method);
      return family === "ByTestId" ? 1 : family ? QUERY_WEIGHTS[family] : 0.2;
    });
    const weight = weights.reduce((sum, value) => sum + value, 0);
    const deduction = Math.round((1 - weight / weights.length) * 100);
    if (deduction > 0) {
      const affected = weights.filter((value) => value < 1).length;
      reasons.push(
        createReason(
          "recorded-query-stability",
          "queryQuality",
          "negative",
          deduction,
          `${affected} of ${weights.length} recorded queries receive lower stability weights.`,
          "advisory",
          findingScope(affected, weights.length, "queries")
        )
      );
    }
  }

  if (signals.roleQueryCount > 0) {
    reasons.push(
      createReason(
        "role-queries",
        "queryQuality",
        "positive",
        8,
        `Recovered role-based queries cover ${signals.roleQueryCount} interaction(s).`
      )
    );
  }

  if (signals.visibilityOnlyTestCount > 0) {
    reasons.push(
      createReason(
        "visibility-assertions-only",
        "assertionSpecificity",
        "negative",
        10 *
          affectedShare(
            signals.visibilityOnlyTestCount,
            analysis.assertionBlockCount
          ),
        `${signals.visibilityOnlyTestCount} of ${analysis.assertionBlockCount} test blocks assert only visibility.`,
        "advisory",
        findingScope(
          signals.visibilityOnlyTestCount,
          analysis.assertionBlockCount,
          "blocks",
          analysis.lines.visibilityBlocks
        )
      )
    );
  }

  if (analysis.weakOnlyTestCount > 0) {
    reasons.push(
      createReason(
        "weak-assertions-only",
        "assertionSpecificity",
        "negative",
        60 *
          affectedShare(
            analysis.weakOnlyTestCount,
            analysis.assertionBlockCount
          ),
        `${analysis.weakOnlyTestCount} of ${analysis.assertionBlockCount} test blocks use only weak presence or visibility checks.`,
        "advisory",
        findingScope(
          analysis.weakOnlyTestCount,
          analysis.assertionBlockCount,
          "blocks",
          analysis.lines.weakBlocks
        )
      )
    );
  }

  if (analysis.staticRenderTestCount > 0) {
    reasons.push(
      createReason(
        "static-render-assertions",
        "assertionSpecificity",
        "negative",
        50 *
          affectedShare(
            analysis.staticRenderTestCount,
            analysis.assertionBlockCount
          ),
        `${analysis.staticRenderTestCount} of ${analysis.assertionBlockCount} test blocks only check what is visible or present on render.`,
        "advisory",
        findingScope(
          analysis.staticRenderTestCount,
          analysis.assertionBlockCount,
          "blocks",
          analysis.lines.staticRenderBlocks
        )
      )
    );
  }

  if (!analysis.hasRecognizedAssertion) {
    reasons.push(
      createReason(
        "no-assertions",
        "assertionSpecificity",
        "negative",
        100,
        "The test has no load-bearing assertions.",
        "blocker"
      )
    );
  }
  if (analysis.unverifiedScenarioCount > 0) {
    reasons.push(
      createReason(
        "unverified-scenario",
        "testStructure",
        "negative",
        80 *
          affectedShare(
            analysis.unverifiedScenarioCount,
            analysis.assertionBlockCount,
            0.4
          ),
        `Taro recognizes no assertion in ${analysis.unverifiedScenarioCount} of ${analysis.assertionBlockCount} test blocks.`,
        "advisory",
        findingScope(
          analysis.unverifiedScenarioCount,
          analysis.assertionBlockCount,
          "blocks",
          analysis.lines.unverifiedBlocks
        )
      )
    );
  }

  if (analysis.implementationDetailAssertionCount > 0) {
    reasons.push(
      createReason(
        "implementation-detail-assertions",
        "assertionSpecificity",
        "negative",
        64 *
          affectedShare(
            analysis.implementationDetailAssertionCount,
            analysis.assertionCount
          ),
        `${analysis.implementationDetailAssertionCount} of ${analysis.assertionCount} assertions check classes or styles.`,
        "advisory",
        findingScope(
          analysis.implementationDetailAssertionCount,
          analysis.assertionCount,
          "assertions",
          analysis.lines.implementationAssertions
        )
      )
    );
  }

  if (signals.strongAssertionCount > 0) {
    reasons.push(
      createReason(
        "strong-assertions",
        "assertionSpecificity",
        "positive",
        8,
        `Strong matcher usage covers ${signals.strongAssertionCount} assertion(s).`
      )
    );
  }

  if (signals.placeholderRenderTarget) {
    reasons.push(
      createReason(
        "placeholder-render-target",
        "testStructure",
        "negative",
        25,
        "The test renders the placeholder <App />. Render the component under test.",
        "blocker"
      )
    );
  }

  if (analysis.itCount === 1 && code.length > 2000) {
    reasons.push(
      createReason(
        "overlong-scenario",
        "testStructure",
        "negative",
        20,
        "A single scenario contains enough setup or steps to obscure the behavior under test.",
        "advisory"
      )
    );
  }

  if (signals.boundaryWarningCount > 0) {
    reasons.push(
      createReason(
        "boundary-warnings",
        "testStructure",
        "negative",
        20,
        "Resolve the render or mock boundary warnings in the test.",
        "blocker"
      )
    );
  }

  if (signals.multipleTestBlocks) {
    reasons.push(
      createReason(
        "multiple-tests",
        "testStructure",
        "positive",
        6,
        "The suite is organized into multiple test blocks where the flow allows it."
      )
    );
  }

  if (branchCoverage.partialCoverage) {
    reasons.push(
      createReason(
        "branch-coverage-signal",
        "testStructure",
        "neutral",
        0,
        `The suite has ${analysis.itCount} test block(s), while the component surface suggests up to ${signals.minimumExpectedTestCount} branch, handler, or utility-focused cases. Treat this as advisory context, not a required test count.`,
        "advisory"
      )
    );
  }

  const missingHighSignalBranchFamilies =
    collectMissingHighSignalBranchFamilies(code, componentContext);
  if (missingHighSignalBranchFamilies.length > 0) {
    reasons.push(
      createReason(
        "source-branch-family-gap",
        "testStructure",
        "negative",
        16,
        `High-signal source branches appear uncovered: ${missingHighSignalBranchFamilies.join(", ")}.`,
        "blocker"
      )
    );
  }

  if (
    analysis.itCount >= 3 &&
    signals.duplicatedInlineRenderCount > 1 &&
    !signals.hasBasePropsConstant &&
    !signals.hasOverrideRenderHelper
  ) {
    reasons.push(
      createReason(
        "hardcoded-fixture",
        "testStructure",
        "negative",
        10 *
          affectedShare(
            analysis.inlineFixtureBlockCount,
            analysis.assertionBlockCount
          ),
        `${analysis.inlineFixtureBlockCount} of ${analysis.assertionBlockCount} test blocks use inline render props without a shared fixture.`,
        "advisory",
        findingScope(
          analysis.inlineFixtureBlockCount,
          analysis.assertionBlockCount,
          "blocks",
          analysis.lines.inlineFixtureBlocks
        )
      )
    );
  }

  if (signals.fireEventCount > 0) {
    reasons.push(
      createReason(
        "fire-event-usage",
        "testStructure",
        "negative",
        (componentContext.componentEventHandlerCount > 0 ? 70 : 60) *
          affectedShare(signals.fireEventCount, analysis.interactionCount),
        `fireEvent is used for ${signals.fireEventCount} of ${analysis.interactionCount} interactions.`,
        "advisory",
        findingScope(
          signals.fireEventCount,
          analysis.interactionCount,
          "interactions",
          analysis.lines.fireEvents
        )
      )
    );
  }

  if (
    componentContext.exportedUtilityNames.length > 0 &&
    !signals.hasStandaloneUtilityDescribe
  ) {
    reasons.push(
      createReason(
        "untested-exports",
        "testStructure",
        "negative",
        10,
        `Exported utilities (${componentContext.exportedUtilityNames.join(", ")}) are not covered by a standalone describe block.`,
        "advisory"
      )
    );
  }

  for (const issue of boundaryIssues) {
    const code = BOUNDARY_REASON_CODES[issue.kind];
    // The repo contract already carries the helper finding and its deduction.
    if (code === "helper-assertion") continue;
    reasons.push(
      createReason(
        code,
        code === "positional-role-query" ? "queryQuality" : "boundaryIsolation",
        "negative",
        10,
        issue.message,
        "advisory"
      )
    );
  }

  reasons.push(...mockCompleteness.reasons);

  for (const issue of repoContractIssues) {
    const config = REPO_CONTRACT_REASON_CONFIG[issue.code];
    reasons.push(
      createReason(
        issue.code,
        config.dimension,
        "negative",
        config.weight *
          (issue.scope
            ? affectedShare(issue.scope.affected, issue.scope.total)
            : 1),
        formatRepoContractReason(issue),
        config.severity,
        issue.scope
      )
    );
  }

  if (markerQualityGate.failing) {
    reasons.push(
      createReason(
        "marker-quality-gate-fail",
        "assertionSpecificity",
        "negative",
        45,
        `QUAL-02 warning: ${markerQualityGate.message}`,
        "blocker"
      )
    );
  } else if (markerQualityGate.reason === "markers-fully-converted") {
    reasons.push(
      createReason(
        "marker-quality-gate-pass",
        "assertionSpecificity",
        "positive",
        8,
        `QUAL-02 passed: ${markerQualityGate.message}`
      )
    );
  } else {
    reasons.push(
      createReason(
        "marker-quality-gate-pass-no-markers",
        "assertionSpecificity",
        "positive",
        4,
        `QUAL-02 passed: ${markerQualityGate.message}`
      )
    );
  }

  if (markerDiagnostics.placementCorrections > 0) {
    const corrected = markerDiagnostics.placementCorrections;
    const markers = Math.max(corrected, markerCoverage.detected);
    reasons.push(
      createReason(
        "marker-placement-corrections",
        "boundaryIsolation",
        "negative",
        14 * affectedShare(corrected, markers),
        `${corrected} of ${markers} assertion markers needed a placement correction.`,
        "advisory",
        findingScope(corrected, markers, "assertions")
      )
    );
  }

  if (markerDiagnostics.placementConflicts > 0) {
    reasons.push(
      createReason(
        "marker-placement-conflicts",
        "boundaryIsolation",
        "negative",
        18,
        `${markerDiagnostics.placementConflicts} semantic marker(s) could not be assigned to a single safe scenario.`,
        "blocker"
      )
    );
  }

  return reasons.sort(compareReasons);
}

function deriveBlockers(reasons: ScoreReason[], limit = 2): string[] {
  const blockerReasons = reasons
    .filter(
      (reason) => reason.impact === "negative" && reason.severity === "blocker"
    )
    .sort(compareReasons);

  if (blockerReasons.length > 0) {
    return blockerReasons.slice(0, limit).map((reason) => reason.message);
  }

  return reasons
    .filter((reason) => reason.impact === "negative")
    .sort(compareReasons)
    .slice(0, limit)
    .map((reason) => reason.message);
}

function calculateAggregateScore(
  dimensions: ScoreDimensions
): Pick<GenerationScoreResult, "total" | "grade"> {
  const total = clampScore(
    dimensions.queryQuality * 0.3 +
      dimensions.assertionSpecificity * 0.25 +
      dimensions.testStructure * 0.2 +
      dimensions.boundaryIsolation * 0.25
  );

  return { total, grade: toGrade(total) };
}

function resolveMarkerCoverage(
  markerCoverage?: Partial<MarkerCoverageTotals>
): MarkerCoverageTotals {
  return {
    detected: normalizeCount(markerCoverage?.detected),
    emitted: normalizeCount(markerCoverage?.emitted),
    unresolved: normalizeCount(markerCoverage?.unresolved),
  };
}

function resolveMarkerDiagnostics(
  markerDiagnostics?: Partial<MarkerReviewDiagnostics>
): MarkerReviewDiagnostics {
  return {
    canonicalRecoveries: normalizeCount(markerDiagnostics?.canonicalRecoveries),
    placementConflicts: normalizeCount(markerDiagnostics?.placementConflicts),
    placementCorrections: normalizeCount(
      markerDiagnostics?.placementCorrections
    ),
  };
}

function deriveMarkerQualityGate(
  markerCoverage: MarkerCoverageTotals
): MarkerQualityGateState {
  if (markerCoverage.detected === 0) {
    return {
      status: "pass",
      reason: "no-markers-detected",
      failing: false,
      message: "No semantic markers were detected in this run.",
    };
  }

  if (markerCoverage.emitted === 0) {
    return {
      status: "warn",
      reason: "zero-marker-conversion",
      failing: true,
      message:
        "Semantic markers were detected, but no marker-derived assertions were emitted.",
    };
  }

  if (markerCoverage.unresolved > 0) {
    return {
      status: "warn",
      reason: "markers-partially-converted",
      failing: true,
      message:
        "Marker-derived assertions were emitted, but unresolved semantic markers remain.",
    };
  }

  return {
    status: "pass",
    reason: "markers-fully-converted",
    failing: false,
    message:
      "All detected semantic markers were converted into marker-derived assertions.",
  };
}

function resolveScoreGeneratedTestOptions(
  input: QueryResult[] | ScoreGeneratedTestOptions | undefined
): {
  queryResults: QueryResult[];
  markerCoverage: MarkerCoverageTotals;
  markerDiagnostics: MarkerReviewDiagnostics;
  componentContext: NormalizedComponentScoreContext;
  queryEvidencePolicy: "recording-aware" | "code-only";
} {
  if (Array.isArray(input)) {
    return {
      queryResults: input,
      markerCoverage: resolveMarkerCoverage(),
      markerDiagnostics: resolveMarkerDiagnostics(),
      componentContext: normalizeComponentScoreContext(),
      queryEvidencePolicy: "recording-aware",
    };
  }

  if (input && typeof input === "object") {
    return {
      queryResults: input.queryResults ?? [],
      markerCoverage: resolveMarkerCoverage(input.markerCoverage),
      markerDiagnostics: resolveMarkerDiagnostics(input.markerDiagnostics),
      componentContext: normalizeComponentScoreContext(input),
      queryEvidencePolicy: input.queryEvidencePolicy ?? "recording-aware",
    };
  }

  return {
    queryResults: [],
    markerCoverage: resolveMarkerCoverage(),
    markerDiagnostics: resolveMarkerDiagnostics(),
    componentContext: normalizeComponentScoreContext(),
    queryEvidencePolicy: "recording-aware",
  };
}

export function scoreGeneratedTest(
  code: string,
  input: QueryResult[] | ScoreGeneratedTestOptions = [],
  analyzedCode?: TestCodeAnalysis
): GenerationScoreResult {
  const {
    queryResults,
    markerCoverage,
    markerDiagnostics,
    componentContext,
    queryEvidencePolicy,
  } = resolveScoreGeneratedTestOptions(input);
  const markerQualityGate = deriveMarkerQualityGate(markerCoverage);
  const boundaryIssues = analyzeBoundaryIsolation(code);
  const repoContractIssues = detectRepoContractIssues(code, boundaryIssues);
  const analysis = analyzedCode ?? analyzeTestCode(code, componentContext);
  const branchCoverage = buildBranchCoverageSignal(
    analysis.itCount,
    componentContext
  );
  const mockCompleteness = analyzeMockCompleteness({
    componentImportReferences: componentContext.componentImportReferences,
    dynamicImportTargets: componentContext.dynamicImportTargets,
    mockTargets: analysis.mockTargets,
  });
  const signals = collectSignals({
    code,
    queryResults,
    boundaryIssueCount: boundaryIssues.length,
    analysis,
    branchCoverage,
    missingMockCount: mockCompleteness.missingMockCount,
  });
  const findings = collectReasons({
    code,
    signals,
    analysis,
    boundaryIssues,
    markerCoverage,
    markerQualityGate,
    markerDiagnostics,
    repoContractIssues,
    branchCoverage,
    componentContext,
    mockCompleteness,
    queryEvidencePolicy,
    queryResults,
  });
  const { dimensions, reasons } = applyDeductions(findings, GENERATION_CAPS);
  const blockers = deriveBlockers(reasons);
  const aggregate = calculateAggregateScore(dimensions);
  const hasBlockerReason = reasons.some(
    (reason) => reason.impact === "negative" && reason.severity === "blocker"
  );

  return {
    ...aggregate,
    dimensions,
    signals,
    reasons,
    blockers,
    repoContractIssueCount: repoContractIssues.length,
    requiresReview:
      repoContractIssues.length > 0 ||
      markerQualityGate.failing ||
      markerDiagnostics.placementCorrections > 0 ||
      markerDiagnostics.placementConflicts > 0 ||
      hasBlockerReason,
    markerCoverage,
    markerDiagnostics,
    markerQualityGate,
  };
}

import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

import {
  classifyBoundaryKind,
  discoverBoundaryImportsFromSource,
  getBoundaryGuardrailReason,
  inferBoundaryPattern,
} from "#core/boundary-learning.ts";
import { loadDynamicImportTargets } from "#core/component-score-context.ts";
import type {
  RepoRenderTargetCandidate,
  ResolvedTaroPackageProfile,
  TaroBoundaryKind,
  TaroBoundaryProfile,
  TaroTestRunner,
} from "#types/state.ts";

interface BoundarySupportFilePlan {
  path: string;
  content: string;
  lowConfidence: boolean;
}

interface BoundarySupportPlan {
  importLines: string[];
  mockBlocks: string[];
  runner?: TaroTestRunner;
  setupLines: string[];
  supportFiles: BoundarySupportFilePlan[];
  warnings: string[];
  requiresReview: boolean;
}

function toImportPath(fromDir: string, targetPath: string): string {
  const withoutExtension = targetPath.replace(/\.[^.]+$/u, "");
  const relativePath = relative(fromDir, withoutExtension).replace(/\\/g, "/");
  if (relativePath.startsWith(".")) {
    return relativePath;
  }
  return `./${relativePath}`;
}

function toPascalCase(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

function normalizeBoundaryFileBase(target: string): string {
  return target
    .replace(/^@/u, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function deriveSupportExportNames(target: string) {
  const base = toPascalCase(normalizeBoundaryFileBase(target));
  return {
    factoryExport: `create${base}Mock`,
    resetExport: `reset${base}Mock`,
  };
}

function isScaffoldableBoundaryKind(kind: TaroBoundaryKind): boolean {
  return ["data-module", "server-action", "network-client", "auth"].includes(
    kind
  );
}

function deriveSupportPath(
  projectRoot: string,
  packageProfile: ResolvedTaroPackageProfile,
  target: string
): string {
  const preferredRoot =
    packageProfile.fixtureRoots.find(
      (root) => root.source === "directory" && root.kind === "mocks"
    )?.path ??
    packageProfile.fixtureRoots.find(
      (root) => root.source === "directory" && root.kind === "fixtures"
    )?.path ??
    packageProfile.fixtureRoots.find(
      (root) => root.source === "directory" && root.kind === "factories"
    )?.path ??
    `${packageProfile.packagePath === "." ? "" : `${packageProfile.packagePath}/`}src/tests/mocks`;
  const relativeRoot = preferredRoot.replace(/\\/g, "/").replace(/^\.\//u, "");
  return resolve(
    projectRoot,
    relativeRoot,
    `${normalizeBoundaryFileBase(target)}.mock.ts`
  );
}

function buildVitestMockBlock(target: string, factoryExport: string): string {
  return [
    `vi.mock('${target}', async (importOriginal) => {`,
    `  const actual = await importOriginal<typeof import('${target}')>()`,
    `  return { ...actual, ...${factoryExport}() }`,
    `})`,
  ].join("\n");
}

function buildJestMockBlock(target: string, factoryExport: string): string {
  return [
    `jest.mock('${target}', () => {`,
    `  const actual = jest.requireActual('${target}')`,
    `  return { ...actual, ...${factoryExport}() }`,
    `})`,
  ].join("\n");
}

function buildSvgMockBlock(target: string, runner: TaroTestRunner): string {
  if (runner === "jest") {
    return [
      `jest.mock('${target}', () => ({`,
      `  __esModule: true,`,
      `  default: (props) => <svg aria-hidden="true" {...props} />,`,
      `}))`,
    ].join("\n");
  }

  return [
    `vi.mock('${target}', () => ({`,
    `  default: (props) => <svg aria-hidden="true" {...props} />,`,
    `}))`,
  ].join("\n");
}

function buildNextLinkMockBlock(
  runner: TaroTestRunner,
  outputPath: string
): string {
  // Use Next's real anchor and URL handling; isolate only automatic prefetch.
  const typed = /\.[cm]?tsx?$/u.test(outputPath);
  const typeArgs = typed
    ? `<import("react").ComponentRef<typeof actual.default>, import("react").ComponentPropsWithoutRef<typeof actual.default>>`
    : "";
  // Keep the delegated component named for React DevTools, stack traces and
  // consumers' react/display-name lint gate (including generated TSX tests).
  const component = `  const Link = React.forwardRef${typeArgs}(function TaroNextLink(props, ref) { return React.createElement(actual.default, { ...props, ref, prefetch: false }) })`;
  if (runner === "jest") {
    const nextType = typed ? `<typeof import('next/link')>` : "";
    const reactType = typed ? `<typeof import('react')>` : "";
    return [
      `jest.mock('next/link', () => {`,
      `  const actual = jest.requireActual${nextType}('next/link')`,
      `  const React = jest.requireActual${reactType}('react')`,
      component,
      `  return { ...actual, __esModule: true, default: Link }`,
      `})`,
    ].join("\n");
  }

  const nextType = typed ? `<typeof import('next/link')>` : "";
  return [
    `vi.mock('next/link', async (importOriginal) => {`,
    `  const actual = await importOriginal${nextType}()`,
    `  const React = await import('react')`,
    component,
    `  return { ...actual, default: Link }`,
    `})`,
  ].join("\n");
}

/** Observe the framework boundary without replacing its not-found semantics. */
function buildNextNotFoundMockBlock(runner: TaroTestRunner): string {
  if (runner === "jest") {
    return [
      `jest.mock('next/navigation', () => {`,
      `  const actual = jest.requireActual('next/navigation')`,
      `  return { ...actual, notFound: jest.fn(actual.notFound) }`,
      `})`,
    ].join("\n");
  }
  return [
    `vi.mock('next/navigation', async (importOriginal) => {`,
    `  const actual = await importOriginal<typeof import('next/navigation')>()`,
    `  return { ...actual, notFound: vi.fn(actual.notFound) }`,
    `})`,
  ].join("\n");
}

function buildNextDynamicMockBlock(runner: TaroTestRunner): string {
  const helperLines = [
    `function __taroDynamicPlaceholder() {`,
    `  return null`,
    `}`,
  ];

  if (runner === "jest") {
    return [
      ...helperLines,
      `jest.mock('next/dynamic', () => ({`,
      `  __esModule: true,`,
      `  default: () => __taroDynamicPlaceholder,`,
      `}))`,
    ].join("\n");
  }

  return [
    ...helperLines,
    `vi.mock('next/dynamic', () => ({`,
    `  default: () => __taroDynamicPlaceholder,`,
    `}))`,
  ].join("\n");
}

function buildDynamicModulePlaceholderMockBlock(
  target: string,
  runner: TaroTestRunner
): string {
  const testId = `taro-dynamic-${normalizeBoundaryFileBase(target)}`;

  if (runner === "jest") {
    return [
      `jest.mock('${target}', () => ({`,
      `  __esModule: true,`,
      `  default: () => <div data-testid="${testId}" />,`,
      `}))`,
    ].join("\n");
  }

  return [
    `vi.mock('${target}', () => ({`,
    `  default: () => <div data-testid="${testId}" />,`,
    `}))`,
  ].join("\n");
}

function inferImportStyleFromSection(importSection: string[]): "esm" | "cjs" {
  const hasEsm = importSection.some((line) => /^\s*import\b/u.test(line));
  const hasCjs = importSection.some(
    (line) =>
      /^\s*require\(/u.test(line) ||
      /^\s*const\s+.+\s*=\s*require\(/u.test(line)
  );

  return hasCjs && !hasEsm ? "cjs" : "esm";
}

function buildFrameworkImportLine(
  runner: TaroTestRunner,
  importStyle: "esm" | "cjs",
  members: string[]
): string | null {
  if (members.length === 0 || runner === "unknown") {
    return null;
  }

  const uniqueMembers = [...new Set(members)].sort();
  if (runner === "vitest") {
    return importStyle === "cjs"
      ? `const { ${uniqueMembers.join(", ")} } = require('vitest')`
      : `import { ${uniqueMembers.join(", ")} } from 'vitest'`;
  }

  if (runner === "jest") {
    return importStyle === "cjs"
      ? `const { ${uniqueMembers.join(", ")} } = require('@jest/globals')`
      : `import { ${uniqueMembers.join(", ")} } from '@jest/globals'`;
  }

  return null;
}

function collectMissingFrameworkMembers(
  importSection: string[],
  runner: TaroTestRunner,
  members: string[]
): string[] {
  if (runner === "unknown" || members.length === 0) {
    return [];
  }

  const frameworkImports = importSection
    .filter((line) =>
      runner === "vitest"
        ? /['"]vitest['"]/u.test(line)
        : /['"]@jest\/globals['"]/u.test(line)
    )
    .join("\n");

  return [...new Set(members)].filter(
    (member) => !new RegExp(`\\b${member}\\b`, "u").test(frameworkImports)
  );
}

function buildBoundarySupportPrefix(
  code: string,
  plan: BoundarySupportPlan
): string {
  if (
    plan.importLines.length === 0 &&
    plan.mockBlocks.length === 0 &&
    plan.setupLines.length === 0 &&
    plan.warnings.length === 0
  ) {
    return code;
  }

  const lines = code.split("\n");
  let importEnd = 0;
  while (importEnd < lines.length) {
    const line = lines[importEnd] ?? "";
    if (
      line.trim() === "" ||
      /^\s*import\b/u.test(line) ||
      /^\s*require\(/u.test(line) ||
      /^\s*const\s+.+\s*=\s*require\(/u.test(line)
    ) {
      importEnd += 1;
      continue;
    }
    break;
  }

  const importSection = lines
    .slice(0, importEnd)
    .filter((line) => line.trim().length > 0);
  const rest = lines.slice(importEnd).join("\n").trimStart();
  const parts: string[] = [];
  const importStyle = inferImportStyleFromSection(importSection);
  const frameworkMembers: string[] = [];

  if (plan.setupLines.length > 0) {
    frameworkMembers.push("beforeEach");
  }
  if (plan.mockBlocks.some((block) => block.includes("vi.mock("))) {
    frameworkMembers.push("vi");
  }
  if (plan.mockBlocks.some((block) => block.includes("jest.mock("))) {
    frameworkMembers.push("jest");
  }

  const frameworkImportLine = buildFrameworkImportLine(
    plan.runner ?? "unknown",
    importStyle,
    collectMissingFrameworkMembers(
      importSection,
      plan.runner ?? "unknown",
      frameworkMembers
    )
  );
  if (frameworkImportLine) {
    importSection.push(frameworkImportLine);
  }

  if (plan.importLines.length > 0) {
    importSection.push(...plan.importLines);
  }
  parts.push(importSection.join("\n"));

  if (plan.mockBlocks.length > 0) {
    parts.push(plan.mockBlocks.join("\n\n"));
  }

  if (plan.setupLines.length > 0) {
    parts.push(
      [
        "beforeEach(() => {",
        ...plan.setupLines.map((line) => `  ${line}`),
        "})",
      ].join("\n")
    );
  }

  if (plan.warnings.length > 0) {
    parts.push(
      plan.warnings
        .map((warning) => `// taro-boundary-warning: ${warning}`)
        .join("\n")
    );
  }

  if (rest.length > 0) {
    parts.push(rest);
  }

  return parts.filter((part) => part.trim().length > 0).join("\n\n");
}

function buildScaffoldFile(params: {
  target: string;
  importedNames: string[];
}): {
  content: string;
  factoryExport: string;
  resetExport: string;
  overrideExports: string[];
  lowConfidence: boolean;
} {
  const { factoryExport, resetExport } = deriveSupportExportNames(
    params.target
  );
  const hookNames = params.importedNames.filter((name) => name !== "default");
  const overrideExports: string[] = [];
  const exportBlocks: string[] = [];
  const resetLines: string[] = [];
  const lowConfidence = hookNames.length > 0;

  for (const name of hookNames) {
    const exportName = `${name}Mock`;
    overrideExports.push(exportName);

    exportBlocks.push(`export const ${exportName} = vi.fn()`);
    resetLines.push(`${exportName}.mockReset()`);
  }

  const factoryAssignments = hookNames
    .filter((name) => name !== "default")
    .map((name) => `    ${name}: ${name}Mock,`);

  const content = [
    `import { vi } from 'vitest'`,
    ``,
    `/**`,
    ` * Low-confidence scaffold for ${params.target}.`,
    ` * Keep this module shape-only until repo-local support examples are available.`,
    ` */`,
    ...exportBlocks,
    ``,
    `export function ${factoryExport}() {`,
    `  return {`,
    ...factoryAssignments,
    `  }`,
    `}`,
    ``,
    `export function ${resetExport}() {`,
    ...(resetLines.length > 0
      ? resetLines.map((line) => `  ${line}`)
      : ["  // TODO: add reset behavior once concrete support exports exist"]),
    `}`,
    ``,
  ].join("\n");

  return {
    content,
    factoryExport,
    resetExport,
    overrideExports,
    lowConfidence,
  };
}

async function scaffoldBoundaryProfile(params: {
  projectRoot: string;
  outputPath: string;
  packageProfile: ResolvedTaroPackageProfile;
  target: string;
  importedNames: string[];
}): Promise<{
  profile: TaroBoundaryProfile;
  filePlan: BoundarySupportFilePlan;
  warning: string;
}> {
  const supportPath = deriveSupportPath(
    params.projectRoot,
    params.packageProfile,
    params.target
  );
  const fromDir = dirname(params.outputPath);
  const scaffold = buildScaffoldFile({
    target: params.target,
    importedNames: params.importedNames,
  });

  return {
    profile: {
      target: params.target,
      kind: classifyBoundaryKind(params.target),
      strategy: "scaffolded-module-factory",
      guardrailReason: null,
      supportImportPath: toImportPath(fromDir, supportPath),
      supportPath: relative(params.projectRoot, supportPath).replace(
        /\\/g,
        "/"
      ),
      supportExports: {
        factoryExport: scaffold.factoryExport,
        resetExport: scaffold.resetExport,
        overrideExports: scaffold.overrideExports,
        spyExports: [],
        fixtureExports: [],
      },
      payloadSource: "manual",
      confidence: "low",
      files: [],
      evidence: ["Generated low-confidence scaffold"],
      conflictTargets: [],
      lowConfidenceScaffold: scaffold.lowConfidence,
    },
    filePlan: {
      path: supportPath,
      content: scaffold.content,
      lowConfidence: scaffold.lowConfidence,
    },
    warning: `Scaffolded central boundary support for ${params.target}; replace the placeholder seam in ${relative(params.projectRoot, supportPath).replace(/\\/g, "/")} with repo-local mock behavior before relying on it.`,
  };
}

export async function planBoundarySupport(params: {
  projectRoot: string;
  outputPath: string;
  packageProfile: ResolvedTaroPackageProfile | null;
  renderTargetFile: string | null;
  renderTarget: RepoRenderTargetCandidate | null;
}): Promise<BoundarySupportPlan> {
  const plan: BoundarySupportPlan = {
    importLines: [],
    mockBlocks: [],
    runner: params.packageProfile?.effectiveRunner ?? "unknown",
    setupLines: [],
    supportFiles: [],
    warnings: [],
    requiresReview: false,
  };

  const { packageProfile, renderTargetFile } = params;
  if (!packageProfile || !renderTargetFile) {
    return plan;
  }

  const discoveredImports =
    await discoverBoundaryImportsFromSource(renderTargetFile);
  if (discoveredImports.length === 0) {
    return plan;
  }

  const boundaryProfiles = new Map(
    packageProfile.boundaryProfiles.map((profile) => [profile.target, profile])
  );
  const exemplar =
    params.renderTarget &&
    packageProfile.boundaryExemplars.find(
      (candidate) => candidate.file === params.renderTarget?.sourceTestFile
    );
  const relevantTargets = new Set(exemplar?.boundaryTargets ?? []);
  if (relevantTargets.size === 0) {
    for (const importedBoundary of discoveredImports) {
      if (
        isScaffoldableBoundaryKind(importedBoundary.kind) ||
        importedBoundary.kind === "router" ||
        boundaryProfiles.has(importedBoundary.target)
      ) {
        relevantTargets.add(importedBoundary.target);
      }
    }
  }

  for (const importedBoundary of discoveredImports) {
    const target = importedBoundary.target;
    const strategy = packageProfile.boundaryPolicies[target];
    // Explicit keep-real policy applies before scaffold inference, including
    // the first target in a package with no learned boundary profile.
    if (
      packageProfile.forbidMocks.includes(target) ||
      packageProfile.forbidBoundaryTargets.includes(target) ||
      strategy === "forbid" ||
      strategy === "real-runtime"
    ) {
      continue;
    }
    const boundaryMockRunner =
      packageProfile.effectiveRunner === "jest" ||
      packageProfile.mockPattern.value === "jest.mock"
        ? "jest"
        : "vitest";

    if (importedBoundary.target.endsWith(".svg")) {
      const mockBlock = buildSvgMockBlock(
        importedBoundary.target,
        boundaryMockRunner
      );
      if (!plan.mockBlocks.includes(mockBlock)) {
        plan.mockBlocks.push(mockBlock);
      }
      continue;
    }

    if (importedBoundary.target === "next/link") {
      const mockBlock = buildNextLinkMockBlock(
        boundaryMockRunner,
        params.outputPath
      );
      if (!plan.mockBlocks.includes(mockBlock)) {
        plan.mockBlocks.push(mockBlock);
      }
      continue;
    }

    if (
      target === "next/navigation" &&
      importedBoundary.importedNames.length === 1 &&
      importedBoundary.importedNames[0] === "notFound" &&
      !boundaryProfiles.has(target)
    ) {
      const mockBlock = buildNextNotFoundMockBlock(boundaryMockRunner);
      if (!plan.mockBlocks.includes(mockBlock)) plan.mockBlocks.push(mockBlock);
      continue;
    }

    if (importedBoundary.target === "next/dynamic") {
      const dynamicImportTargets =
        await loadDynamicImportTargets(renderTargetFile);

      if (dynamicImportTargets.length > 0) {
        for (const dynamicTarget of dynamicImportTargets) {
          const mockBlock = buildDynamicModulePlaceholderMockBlock(
            dynamicTarget,
            boundaryMockRunner
          );
          if (!plan.mockBlocks.includes(mockBlock)) {
            plan.mockBlocks.push(mockBlock);
          }
        }
        plan.warnings.push(
          `next/dynamic was reduced to module-identity placeholders for ${dynamicImportTargets.join(", ")}. If the test depends on the loaded child behavior, replace the placeholder with a repo-local mock example.`
        );
      } else {
        const mockBlock = buildNextDynamicMockBlock(boundaryMockRunner);
        if (!plan.mockBlocks.includes(mockBlock)) {
          plan.mockBlocks.push(mockBlock);
        }
        plan.warnings.push(
          "next/dynamic was reduced to a null placeholder shim. If the test depends on the loaded child, replace it with a repo-local mock example."
        );
      }
      plan.requiresReview = true;
      continue;
    }

    if (importedBoundary.guardrailReason === "repo-owned-ui-wrapper") {
      const conflictingProfile =
        boundaryProfiles.get(importedBoundary.target) ?? null;
      if (conflictingProfile && conflictingProfile.strategy !== "forbid") {
        plan.warnings.push(
          `Keeping ${importedBoundary.target} real at test time because it is a ${importedBoundary.guardrailReason}; fix environment issues at the source instead of mocking around the UI boundary.`
        );
        plan.requiresReview = true;
      }
      continue;
    }
    if (!relevantTargets.has(importedBoundary.target)) {
      continue;
    }

    let profile = boundaryProfiles.get(importedBoundary.target) ?? null;
    if (
      !profile &&
      packageProfile.effectiveQueryHookPolicy === "avoid" &&
      isScaffoldableBoundaryKind(importedBoundary.kind)
    ) {
      const scaffolded = await scaffoldBoundaryProfile({
        projectRoot: params.projectRoot,
        outputPath: params.outputPath,
        packageProfile,
        target: importedBoundary.target,
        importedNames: importedBoundary.importedNames,
      });
      profile = scaffolded.profile;
      plan.supportFiles.push(scaffolded.filePlan);
      plan.warnings.push(scaffolded.warning);
      plan.requiresReview =
        plan.requiresReview || scaffolded.filePlan.lowConfidence;
    }

    if (!profile) {
      continue;
    }

    const pattern =
      profile.pattern ??
      inferBoundaryPattern({
        strategy: profile.strategy,
        guardrailReason: profile.guardrailReason,
        supportImportPath: profile.supportImportPath,
        supportExports: profile.supportExports,
      });

    if (
      pattern === "partial-support-import" &&
      profile.supportImportPath &&
      !profile.supportExports.factoryExport
    ) {
      const importLine = `import '${profile.supportImportPath}'`;
      if (!plan.importLines.includes(importLine)) {
        plan.importLines.push(importLine);
      }
      if (profile.supportExports.resetExport) {
        const resetImportLine = `import { ${profile.supportExports.resetExport} } from '${profile.supportImportPath}'`;
        if (!plan.importLines.includes(resetImportLine)) {
          plan.importLines.push(resetImportLine);
        }
        plan.setupLines.push(`${profile.supportExports.resetExport}()`);
      }
      continue;
    }

    if (
      profile.strategy !== "shared-module-factory" &&
      profile.strategy !== "scaffolded-module-factory"
    ) {
      continue;
    }

    if (
      getBoundaryGuardrailReason(
        profile.target,
        importedBoundary.importedNames
      ) === "repo-owned-ui-wrapper"
    ) {
      plan.warnings.push(
        `Keeping ${profile.target} real at test time because it is a protected UI boundary; fix environment issues at the source instead of mocking around the UI boundary.`
      );
      plan.requiresReview = true;
      continue;
    }

    if (!profile.supportImportPath || !profile.supportExports.factoryExport) {
      plan.warnings.push(
        `Boundary profile for ${profile.target} is incomplete; generated test kept runtime boundary handling explicit.`
      );
      plan.requiresReview = true;
      continue;
    }

    const imports = [profile.supportExports.factoryExport];
    if (profile.supportExports.resetExport) {
      imports.push(profile.supportExports.resetExport);
      plan.setupLines.push(`${profile.supportExports.resetExport}()`);
    }

    const importLine = `import { ${imports.join(", ")} } from '${profile.supportImportPath}'`;
    if (!plan.importLines.includes(importLine)) {
      plan.importLines.push(importLine);
    }

    const mockBlock =
      packageProfile.effectiveRunner === "jest" ||
      packageProfile.mockPattern.value === "jest.mock"
        ? buildJestMockBlock(
            profile.target,
            profile.supportExports.factoryExport
          )
        : buildVitestMockBlock(
            profile.target,
            profile.supportExports.factoryExport
          );
    if (!plan.mockBlocks.includes(mockBlock)) {
      plan.mockBlocks.push(mockBlock);
    }

    if (profile.lowConfidenceScaffold) {
      plan.requiresReview = true;
    }
  }

  return plan;
}

export async function materializeBoundarySupport(
  plan: BoundarySupportPlan
): Promise<void> {
  for (const filePlan of plan.supportFiles) {
    try {
      await access(filePlan.path);
      continue;
    } catch {
      await mkdir(dirname(filePlan.path), { recursive: true });
      await writeFile(filePlan.path, filePlan.content, "utf-8");
    }
  }
}

export function applyBoundarySupport(
  code: string,
  plan: BoundarySupportPlan
): string {
  return buildBoundarySupportPrefix(code, plan);
}

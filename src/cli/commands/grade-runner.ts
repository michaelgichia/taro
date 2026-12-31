import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { toImportPath } from "#cli/commands/generate-paths.ts";
import { logToStderr } from "#cli/commands/log.ts";
import {
  applyExplicitBoundaryPolicy,
  loadComponentScoreContext,
} from "#core/component-score-context.ts";
import { resolveOwnedPath } from "#core/package-root.ts";
import { formatGradeLabel } from "#core/score-utils.ts";
import { appendGeneratedTestRecord, readTaroOverrides } from "#core/state.ts";
import {
  findBestPackageProfile,
  normalizeGeneratedTestHistoryPath,
} from "#core/state-paths.ts";
import { historyForFile, readTestFiles } from "#core/store/grades.ts";
import { migrateStateIfNeeded } from "#core/store/migrate.ts";
import { checkGradeStorePaths, storePaths } from "#core/store/paths.ts";
import { readPackageProfiles } from "#core/store/profile.ts";
import { makeHistoryRecord } from "#core/store/snapshot.ts";
import { readHistoryDetails } from "#core/store/state-compatibility.ts";
import { scoreTestQuality } from "#core/test-quality-scorer.ts";
import type { ComponentScoreContext, ScoreResult } from "#types/score.ts";
import type { TaroState } from "#types/state.ts";
import type { TestFileSource } from "#types/store.ts";

export interface GradePersistenceContext {
  packagePath: string;
  recordingFile: string | null;
}

export interface GradeRunnerResult {
  followUpComments: string[];
  matchedHistoryRecord:
    | TaroState["gradedTests"][number]
    | TaroState["generatedTests"][number]
    | null;
  matchedHistorySource: "graded" | "generated" | null;
  previousRubricVersion?: number | null;
  persistenceContext: GradePersistenceContext;
  gradeResult: ScoreResult;
  testFile: string;
}

async function readGradeHistory(params: {
  projectRoot: string;
  testFile: string;
}): Promise<
  GradePersistenceContext & {
    matched: TaroState["generatedTests"][number] | null;
    source: TestFileSource;
    previousRubricVersion: number | null;
  }
> {
  const { projectRoot, testFile } = params;
  const file = (await readTestFiles(projectRoot)).find(
    (row) => row.testFile === testFile
  );
  if (file) {
    const snapshot = (await historyForFile(projectRoot, file.fileId)).at(-1);
    const hasDetails =
      snapshot &&
      (await resolveOwnedPath(
        projectRoot,
        storePaths(projectRoot).gradeDetails(file.fileId)
      ));
    return {
      packagePath: file.packagePath,
      recordingFile: file.source.path,
      source: file.source,
      previousRubricVersion: snapshot?.rubricVersion ?? null,
      matched: snapshot
        ? makeHistoryRecord(
            file,
            snapshot,
            hasDetails
              ? await readHistoryDetails(projectRoot, snapshot)
              : undefined
          )
        : null,
    };
  }

  const profiles = await readPackageProfiles(projectRoot);
  const profile = profiles && findBestPackageProfile(profiles, testFile);
  return {
    packagePath: profile?.packagePath ?? ".",
    recordingFile: null,
    source: { kind: "none", path: null },
    previousRubricVersion: null,
    matched: null,
  };
}

export function buildGradeFollowUpComments(gradeResult: ScoreResult): string[] {
  const comments = gradeResult.blockers.length
    ? [...gradeResult.blockers]
    : gradeResult.reasons
        .filter(
          (reason) =>
            reason.impact === "negative" &&
            (reason.severity === "blocker" || reason.weight >= 8)
        )
        .map((reason) => reason.message)
        .slice(0, 3);

  if (gradeResult.requiresReview && comments.length === 0) {
    return [
      `Manual review required (${gradeResult.total}/100, ${formatGradeLabel(gradeResult.grade, gradeResult.gradeCappedBy)}).`,
    ];
  }

  if (comments.length === 0) {
    return ["No follow-up required."];
  }

  return [...new Set(comments)];
}

function normalizeComponentScoreContextForOutput(params: {
  componentPath: string;
  componentScoreContext: ComponentScoreContext | null;
  outputPath: string;
}): ComponentScoreContext | null {
  const { componentPath, componentScoreContext, outputPath } = params;
  if (!componentScoreContext) {
    return componentScoreContext;
  }

  const componentDir = dirname(componentPath);
  const outputDir = dirname(outputPath);
  const normalizeImportTarget = (target: string) =>
    target.startsWith("./") || target.startsWith("../")
      ? toImportPath(outputDir, resolve(componentDir, target))
      : target;

  return {
    ...componentScoreContext,
    componentImportReferences:
      componentScoreContext.componentImportReferences?.map((reference) => ({
        ...reference,
        target: normalizeImportTarget(reference.target),
      })) ?? [],
    dynamicImportTargets:
      componentScoreContext.dynamicImportTargets?.map(normalizeImportTarget) ??
      [],
  };
}

async function resolveRecordedComponentScoreContext(params: {
  projectRoot: string;
  recordingFile: string | null;
  testFile: string;
  packagePath?: string;
  followUpComments: string[];
}): Promise<ComponentScoreContext | null> {
  if (!params.recordingFile) {
    return null;
  }

  const resolvedRecordingFile = await resolveOwnedPath(
    params.projectRoot,
    resolve(params.projectRoot, params.recordingFile)
  );
  if (!resolvedRecordingFile) {
    const warning = `Source file not found: ${params.recordingFile}. Scored without component context.`;
    params.followUpComments.push(warning);
    logToStderr(warning);
    return null;
  }
  const overrides = await readTaroOverrides(params.projectRoot);
  const componentScoreContext = applyExplicitBoundaryPolicy(
    await loadComponentScoreContext(resolvedRecordingFile),
    overrides.packages?.[params.packagePath ?? "."]
  );

  return normalizeComponentScoreContextForOutput({
    componentPath: resolvedRecordingFile,
    componentScoreContext,
    outputPath: params.testFile,
  });
}

export async function scoreExistingTest(params: {
  projectRoot: string;
  testFile: string;
  code: string;
  recordingFile: string | null;
  packagePath?: string;
}): Promise<{ gradeResult: ScoreResult; followUpComments: string[] }> {
  const followUpComments: string[] = [];
  const componentScoreContext = await resolveRecordedComponentScoreContext({
    ...params,
    followUpComments,
  });
  const gradeResult = scoreTestQuality(params.code, {
    ...(componentScoreContext ?? {}),
    queryResults: [],
    queryEvidencePolicy: "code-only",
  });
  return {
    gradeResult,
    followUpComments: [
      ...followUpComments,
      ...buildGradeFollowUpComments(gradeResult),
    ],
  };
}

export async function runGradeForTestFile(params: {
  projectRoot: string;
  testFile: string;
}): Promise<GradeRunnerResult> {
  const resolvedTestFile = resolve(params.projectRoot, params.testFile);
  const normalizedTestFile = normalizeGeneratedTestHistoryPath(
    params.projectRoot,
    resolvedTestFile
  );
  await checkGradeStorePaths(params.projectRoot);
  await migrateStateIfNeeded(params.projectRoot);
  const ownedPath = await resolveOwnedPath(
    params.projectRoot,
    resolvedTestFile
  );
  const code = await readFile(ownedPath ?? resolvedTestFile, "utf-8");
  const { matched, source, previousRubricVersion, ...persistenceContext } =
    await readGradeHistory({
      projectRoot: params.projectRoot,
      testFile: normalizedTestFile,
    });
  const { gradeResult, followUpComments } = await scoreExistingTest({
    projectRoot: params.projectRoot,
    recordingFile: persistenceContext.recordingFile,
    packagePath: persistenceContext.packagePath,
    testFile: resolvedTestFile,
    code,
  });

  await appendGeneratedTestRecord(params.projectRoot, {
    packagePath: persistenceContext.packagePath,
    source,
    testFile: normalizedTestFile,
    scoreResult: gradeResult,
  });

  return {
    followUpComments,
    matchedHistoryRecord: matched,
    matchedHistorySource: matched ? "generated" : null,
    previousRubricVersion,
    persistenceContext,
    gradeResult,
    testFile: normalizedTestFile,
  };
}

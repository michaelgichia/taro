import { posix } from "node:path";

import { findGitRoot } from "#core/git-paths.ts";
import { createPathMatcher } from "#core/path-globs.ts";
import { REASON_CATALOG } from "#core/reason-catalog.ts";
import {
  reasonPoints,
  roundRubricDimensions,
  RUBRIC_VERSION,
  summarizePatternPoints,
} from "#core/rubric.ts";
import { taroOverridesSchema } from "#core/state.validation.ts";
import { findBestPackageProfile, toRepoPath } from "#core/state-paths.ts";
import { readBaseline } from "#core/store/baseline.ts";
import {
  readSnapshots,
  readTestFiles,
  trimHistory,
} from "#core/store/grades.ts";
import { readStoreJson } from "#core/store/io.ts";
import { readManifest } from "#core/store/manifest.ts";
import { checkGradeStorePaths, storePaths } from "#core/store/paths.ts";
import { readPackageProfiles } from "#core/store/profile.ts";
import {
  activeRules,
  formatRule,
  readRuleChanges,
  ruleDescription,
} from "#core/store/rules.ts";
import { readGradeRuns } from "#core/store/runs.ts";
import type { GradeRunRow, RuleChange } from "#core/store/schemas.ts";
import { gradeForSnapshot } from "#core/store/snapshot.ts";
import { readSources } from "#core/store/sources.ts";
import { readHistoryDetails } from "#core/store/state-compatibility.ts";
import { findTestFiles, readRtlTest } from "#core/test-discovery.ts";
import { type ReportData, validateReportData } from "#report/schema.ts";
import type { GradeSnapshotRow, TestFileRow } from "#types/store.ts";
import { TARO_VERSION } from "#version.ts";

function mean(scores: number[]): number | null {
  return scores.length
    ? scores.reduce((sum, score) => sum + score, 0) / scores.length
    : null;
}

function median(scores: number[]): number | null {
  const sorted = [...scores].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return null;
  if (sorted.length % 2) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function collectPatterns(
  files: ReportData["files"],
  ruleEffects: ReportData["ruleEffects"],
  latestRun: GradeRunRow | undefined
): ReportData["patterns"] {
  const totals = summarizePatternPoints(files.map(({ reasons }) => reasons));
  const codes = new Set([
    ...Object.keys(totals),
    ...ruleEffects.map(({ code }) => code),
  ]);
  return [...codes].sort().map((code) => {
    const entry = ruleDescription(code);
    return {
      code,
      title: Object.hasOwn(REASON_CATALOG, code)
        ? REASON_CATALOG[code]!.title
        : code,
      fix: entry?.fix ?? null,
      example: entry?.example,
      ruleBlock: entry && formatRule(code, latestRun),
      ...(totals[code] ?? { files: 0, points: 0 }),
    };
  });
}

function coverageFor(
  run: Pick<GradeRunRow, "coveredLines" | "coverable"> | undefined
) {
  if (run?.coveredLines !== undefined && run.coverable !== undefined) {
    return { coveredLines: run.coveredLines, coverable: run.coverable };
  }
}

function buildRuleEffects(
  files: ReportData["files"],
  storedFiles: ReadonlyMap<string, TestFileRow>,
  changes: RuleChange[]
): ReportData["ruleEffects"] {
  const dates = new Map<string, number>();
  for (const { fileId } of files) {
    const at = storedFiles.get(fileId)?.createdAt;
    if (at) dates.set(fileId, Date.parse(at));
  }
  return [...activeRules(changes)].map(
    ([code, at]): ReportData["ruleEffects"][number] => {
      const activatedAt = Date.parse(at);
      const before: ReportData["ruleEffects"][number]["before"] = {
        files: 0,
        affected: 0,
        share: null,
      };
      const since: ReportData["ruleEffects"][number]["before"] = {
        files: 0,
        affected: 0,
        share: null,
      };
      for (const file of files) {
        const createdAt = dates.get(file.fileId);
        if (createdAt === undefined) continue;
        const cohort = createdAt < activatedAt ? before : since;
        cohort.files += 1;
        if (
          file.reasons.some(
            (reason) => reason.code === code && reason.impact === "negative"
          )
        )
          cohort.affected += 1;
      }
      if (before.files) before.share = before.affected / before.files;
      if (since.files) since.share = since.affected / since.files;
      const improved =
        before.share !== null &&
        before.share > 0 &&
        since.share !== null &&
        since.share <= before.share * 0.75;
      return {
        code,
        at,
        before,
        since,
        verdict:
          since.files < 30 ? "too-early" : improved ? "working" : "not-working",
        excludedWithoutCreationDate: files.length - dates.size,
      };
    }
  );
}

export async function buildReportData(
  projectRoot: string
): Promise<ReportData> {
  await checkGradeStorePaths(projectRoot);
  const [
    storedFiles,
    snapshots,
    baseline,
    profiles,
    overrides,
    ruleChanges,
    runs,
    sources,
    manifest,
    gitRoot,
  ] = await Promise.all([
    readTestFiles(projectRoot),
    readSnapshots(projectRoot),
    readBaseline(projectRoot),
    readPackageProfiles(projectRoot),
    readStoreJson(storePaths(projectRoot).overrides, taroOverridesSchema),
    readRuleChanges(projectRoot),
    readGradeRuns(projectRoot),
    readSources(projectRoot),
    readManifest(projectRoot),
    findGitRoot(projectRoot).catch(() => null),
  ]);
  const allRuns = runs
    .filter(({ scope }) => scope === "all")
    .sort(
      (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt)
    );
  const latestRun = allRuns.at(-1);
  const baselineRun =
    baseline &&
    [...allRuns]
      .reverse()
      .find(
        (run) =>
          run.rubricVersion === baseline.rubricVersion &&
          run.createdAt <= baseline.updatedAt &&
          coverageFor(run) !== undefined
      );
  const baselineCoverage = coverageFor(baselineRun || undefined);
  const churnByTest = new Map<string, number>();
  for (const source of sources) {
    if (source.churn90d === undefined) continue;
    for (const id of source.testFileIds) {
      churnByTest.set(id, Math.max(churnByTest.get(id) ?? 0, source.churn90d));
    }
  }
  const ignore = createPathMatcher(overrides?.grade?.ignore ?? []);
  const candidates = await findTestFiles(projectRoot, {
    packageRoot: projectRoot,
    ignore,
  });
  const rtlPaths = new Set<string>();
  for (const absolutePath of candidates) {
    const testFile = toRepoPath(projectRoot, absolutePath)!;
    const profile = profiles && findBestPackageProfile(profiles, testFile);
    if (
      await readRtlTest(absolutePath, projectRoot, profile?.renderHelpers ?? [])
    ) {
      rtlPaths.add(testFile);
    }
  }

  const activeFiles = new Map(
    storedFiles
      .filter(({ testFile }) => rtlPaths.has(testFile))
      .map((file) => [file.fileId, file])
  );
  const retained = trimHistory(
    snapshots.filter(({ fileId }) => activeFiles.has(fileId))
  );
  const historyByFile = new Map<string, GradeSnapshotRow[]>();
  for (const row of retained) {
    const history = historyByFile.get(row.fileId) ?? [];
    history.push(row);
    historyByFile.set(row.fileId, history);
  }
  const histories = [...historyByFile];
  const files: ReportData["files"] = [];
  for (let offset = 0; offset < histories.length; offset += 100) {
    const batch = await Promise.all(
      histories
        .slice(offset, offset + 100)
        .map(
          async ([fileId, history]): Promise<ReportData["files"][number]> => {
            const { testFile } = activeFiles.get(fileId)!;
            const latest = history.at(-1)!;
            const previous = history.at(-2);
            const details = await readHistoryDetails(projectRoot, latest);
            const messages = new Map(
              [
                ...(details?.families.grading?.reasons ?? []),
                ...(details?.families.generation?.reasons ?? []),
              ].map((reason) => [reason.code, reason.message])
            );
            rtlPaths.delete(testFile);
            return {
              fileId,
              testFile,
              folder: posix.dirname(testFile),
              overall: latest.overall,
              ...gradeForSnapshot(latest),
              delta:
                previous?.rubricVersion === latest.rubricVersion
                  ? latest.overall - previous.overall
                  : null,
              baseline:
                baseline?.rubricVersion === latest.rubricVersion
                  ? (baseline.entries[fileId]?.overall ?? null)
                  : null,
              lastGradedAt: latest.createdAt,
              points: latest.reasons.reduce(
                (sum, reason) => sum + reasonPoints(reason),
                0
              ),
              requiresReview: latest.requiresReview,
              dimensions: roundRubricDimensions(latest.dimensions),
              churn90d: gitRoot ? churnByTest.get(fileId) : undefined,
              history: history.map(({ createdAt, overall, rubricVersion }) => ({
                createdAt,
                overall,
                rubricVersion,
              })),
              reasons: latest.reasons.map((reason) => ({
                ...reason,
                points: reasonPoints(reason),
                message:
                  messages.get(reason.code) ??
                  REASON_CATALOG[reason.code]?.title ??
                  reason.code,
              })),
            };
          }
        )
    );
    files.push(...batch);
  }
  files.sort((left, right) => left.testFile.localeCompare(right.testFile));
  const scores = files.map(({ overall }) => overall);
  const gradeCounts = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const file of files) gradeCounts[file.grade]++;
  const ruleEffects = buildRuleEffects(files, activeFiles, ruleChanges);

  return validateReportData({
    ruleEffects,
    meta: {
      packageName:
        manifest?.project?.name ?? profiles?.packages["."]?.packageName ?? null,
      taroVersion: TARO_VERSION,
      rubricVersion: RUBRIC_VERSION,
      hasGit: gitRoot !== null,
    },
    summary: {
      gradedCount: files.length,
      rtlTestCount: files.length + rtlPaths.size,
      cleanCount: files.filter(({ reasons }) =>
        reasons.every(({ impact }) => impact !== "negative")
      ).length,
      mean: mean(scores),
      median: median(scores),
      gradeCounts,
      sourceLines: latestRun?.sourceLines,
      testLines: latestRun?.testLines,
      sourceFiles: latestRun?.sourceFiles,
      sourceFilesWithoutTest: latestRun?.sourceFilesWithoutTest,
      coverage: coverageFor(latestRun),
    },
    runs: allRuns.map(
      ({ runId, createdAt, rubricVersion, mean, files, ...run }) => ({
        runId,
        createdAt,
        rubricVersion,
        mean,
        files,
        coverage: coverageFor(run),
      })
    ),
    baselineCoverage:
      baselineRun && baselineCoverage
        ? { ...baselineCoverage, createdAt: baselineRun.createdAt }
        : undefined,
    patterns: collectPatterns(files, ruleEffects, latestRun),
    files,
    ungraded: [...rtlPaths]
      .sort()
      .map((testFile) => ({ testFile, folder: posix.dirname(testFile) })),
  });
}

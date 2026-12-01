import { posix } from "node:path";

import { z } from "zod";

import { gradeFileSchema } from "#cli/commands/grade-format.ts";
import { createPathMatcher } from "#core/path-globs.ts";
import { REASON_CATALOG } from "#core/reason-catalog.ts";
import {
  reasonPoints,
  roundRubricDimensions,
  RUBRIC_VERSION,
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
import { checkGradeStorePaths, storePaths } from "#core/store/paths.ts";
import { readPackageProfiles } from "#core/store/profile.ts";
import { activeRules, readRuleChanges } from "#core/store/rules.ts";
import {
  gradeSnapshotRowSchema,
  packageRelativePathSchema,
  type RuleChange,
} from "#core/store/schemas.ts";
import { gradeForSnapshot } from "#core/store/snapshot.ts";
import { readHistoryDetails } from "#core/store/state-compatibility.ts";
import { findTestFiles, readRtlTest } from "#core/test-discovery.ts";
import type { GradeSnapshotRow, TestFileRow } from "#types/store.ts";
import { TARO_VERSION } from "#version.ts";

const gradeLetters = gradeSnapshotRowSchema.shape.grade.options;
const count = z.number().int().nonnegative();
const testPath = z.object({
  testFile: packageRelativePathSchema,
  folder: packageRelativePathSchema,
});
const historyPoint = gradeSnapshotRowSchema.pick({
  createdAt: true,
  overall: true,
  rubricVersion: true,
});
const reportFile = gradeFileSchema
  .pick({
    fileId: true,
    overall: true,
    grade: true,
    gradeCappedBy: true,
    delta: true,
    baseline: true,
    requiresReview: true,
    dimensions: true,
    reasons: true,
  })
  .extend({
    ...testPath.shape,
    lastGradedAt: z.string(),
    points: z.number().nonnegative(),
    history: z.array(historyPoint),
  });
const ruleCohort = z.object({
  files: count,
  affected: count,
  share: z.number().min(0).max(1).nullable(),
});
const ruleEffectSchema = z.object({
  code: z.string(),
  at: z.string().datetime(),
  before: ruleCohort,
  since: ruleCohort,
  verdict: z.enum(["too-early", "working", "not-working"]),
  excludedWithoutCreationDate: count,
});

export const reportDataSchema = z.object({
  ruleEffects: z.array(ruleEffectSchema),
  meta: z.object({
    packageName: z.string().nullable(),
    taroVersion: z.string(),
    rubricVersion: gradeSnapshotRowSchema.shape.rubricVersion,
  }),
  summary: z.object({
    gradedCount: count,
    rtlTestCount: count,
    mean: z.number().nullable(),
    median: z.number().nullable(),
    gradeCounts: z.record(gradeSnapshotRowSchema.shape.grade, count),
    trend: z.array(
      z.object({
        week: z.string(),
        rubricVersion: gradeSnapshotRowSchema.shape.rubricVersion,
        mean: z.number(),
        fileCount: count.min(1),
      })
    ),
  }),
  files: z.array(reportFile),
  blockers: z.array(
    z.object({
      code: z.string(),
      title: z.string(),
      fix: z.string(),
      fileIds: z.array(gradeFileSchema.shape.fileId),
    })
  ),
  ungraded: z.array(testPath),
});

export type ReportData = z.infer<typeof reportDataSchema>;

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

function weeklyTrend(
  snapshots: GradeSnapshotRow[]
): ReportData["summary"]["trend"] {
  const weeks = new Map<
    string,
    { week: string; rubricVersion: number; latestByFile: Map<string, number> }
  >();
  for (const row of snapshots) {
    const date = new Date(row.createdAt);
    if (!Number.isFinite(date.getTime())) continue;
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const week = date.toISOString().slice(0, 10);
    const key = `${week}-${row.rubricVersion}`;
    const point = weeks.get(key) ?? {
      week,
      rubricVersion: row.rubricVersion,
      latestByFile: new Map<string, number>(),
    };
    point.latestByFile.set(row.fileId, row.overall);
    weeks.set(key, point);
  }
  return [...weeks.values()].map(({ week, rubricVersion, latestByFile }) => ({
    week,
    rubricVersion,
    mean: mean([...latestByFile.values()])!,
    fileCount: latestByFile.size,
  }));
}

function collectBlockers(files: ReportData["files"]): ReportData["blockers"] {
  const blockers = new Map<string, ReportData["blockers"][number]>();
  for (const file of files) {
    const negativeCodes = new Set(
      file.reasons
        .filter(
          (reason) => reason.impact === "negative" && reason.severity !== "info"
        )
        .map((reason) => reason.code)
    );
    for (const code of negativeCodes) {
      const entry = REASON_CATALOG[code];
      const blocker = blockers.get(code) ?? {
        code,
        title: entry?.title ?? code,
        fix: entry?.fix ?? "Review this reason in the affected tests.",
        fileIds: [],
      };
      blocker.fileIds.push(file.fileId);
      blockers.set(code, blocker);
    }
  }
  return [...blockers.values()].sort(
    (left, right) =>
      right.fileIds.length - left.fileIds.length ||
      left.code.localeCompare(right.code)
  );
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
      const before: z.infer<typeof ruleCohort> = {
        files: 0,
        affected: 0,
        share: null,
      };
      const since: z.infer<typeof ruleCohort> = {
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
  const [storedFiles, snapshots, baseline, profiles, overrides, ruleChanges] =
    await Promise.all([
      readTestFiles(projectRoot),
      readSnapshots(projectRoot),
      readBaseline(projectRoot),
      readPackageProfiles(projectRoot),
      readStoreJson(storePaths(projectRoot).overrides, taroOverridesSchema),
      readRuleChanges(projectRoot),
    ]);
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
  const files: ReportData["files"] = [];
  for (const [fileId, history] of historyByFile) {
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
    files.push({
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
      history: history.map((row) => historyPoint.parse(row)),
      reasons: latest.reasons.map((reason) => ({
        ...reason,
        message:
          messages.get(reason.code) ??
          REASON_CATALOG[reason.code]?.title ??
          reason.code,
      })),
    });
    rtlPaths.delete(testFile);
  }
  files.sort((left, right) => left.testFile.localeCompare(right.testFile));
  const scores = files.map(({ overall }) => overall);
  const gradeCounts = Object.fromEntries(
    gradeLetters.map((letter) => [letter, 0])
  );
  for (const file of files) gradeCounts[file.grade]!++;

  return reportDataSchema.parse({
    ruleEffects: buildRuleEffects(files, activeFiles, ruleChanges),
    meta: {
      packageName: profiles?.packages["."]?.packageName ?? null,
      taroVersion: TARO_VERSION,
      rubricVersion: RUBRIC_VERSION,
    },
    summary: {
      gradedCount: files.length,
      rtlTestCount: files.length + rtlPaths.size,
      mean: mean(scores),
      median: median(scores),
      gradeCounts,
      trend: weeklyTrend(retained),
    },
    files,
    blockers: collectBlockers(files),
    ungraded: [...rtlPaths].map((testFile) => ({
      testFile,
      folder: posix.dirname(testFile),
    })),
  });
}

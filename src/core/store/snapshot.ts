import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { combineRubricDimensions } from "#core/rubric.ts";
import {
  normalizeGeneratedTestHistoryPath,
  toRepoPath,
} from "#core/state-paths.ts";
import {
  computeContentHash,
  computeFileId,
  computeSnapshotId,
} from "#core/store/ids.ts";
import { STORE_FILE_VERSIONS } from "#core/store/schemas.ts";
import type { ExistingTestGradeResult } from "#types/existing-test-grade.ts";
import type { ScoreResult } from "#types/score.ts";
import type {
  TaroGeneratedTestRecord,
  TaroGradedTestRecord,
} from "#types/state.ts";
import type {
  GradeSnapshotRow,
  SnapshotReason,
  TestFileRow,
  TestFileSource,
} from "#types/store.ts";

export function normalizeTestSource(
  projectRoot: string,
  source?: TestFileSource,
  recordingFile?: string | null
): TestFileSource {
  const path = toRepoPath(projectRoot, source ? source.path : recordingFile);
  if (path === null) return { kind: "none", path: null };
  if (source?.kind === "component" || source?.kind === "recording") {
    return { kind: source.kind, path };
  }
  return { kind: path.endsWith(".js") ? "recording" : "component", path };
}

const generationDimensionNames = {
  queryQuality: "queries",
  assertionSpecificity: "assertions",
  testStructure: "structure",
  boundaryIsolation: "boundaries",
} as const;

const gradingDimensionNames = {
  robustness: "queries",
  assertionStrength: "assertions",
  readability: "structure",
  maintainability: "structure",
  mockFidelity: "boundaries",
} as const;

function reduceReasons(
  quality: TaroGeneratedTestRecord["quality"]
): SnapshotReason[] {
  const reasons: SnapshotReason[] = [
    ...(quality.families.generation?.reasons ?? []).map(
      ({ code, dimension, impact, weight, severity }) => ({
        code,
        dimension: generationDimensionNames[dimension],
        impact,
        weight,
        severity,
      })
    ),
    ...(quality.families.grading?.reasons ?? []).map(
      ({ code, dimension, impact, weight, severity }) => ({
        code,
        dimension: gradingDimensionNames[dimension],
        impact,
        weight,
        severity,
      })
    ),
  ];
  return [...new Map(reasons.map((reason) => [reason.code, reason])).values()];
}

export function qualityFromScore(
  scoreResult: ScoreResult
): TaroGeneratedTestRecord["quality"] {
  return {
    overall: scoreResult.overall,
    grade: scoreResult.grade,
    overallSource: "hybrid",
    blockers: scoreResult.blockers,
    families: scoreResult.families,
  };
}

export function qualityFromGrade(
  gradeResult: ExistingTestGradeResult
): TaroGeneratedTestRecord["quality"] {
  return {
    overall: gradeResult.total,
    grade: gradeResult.grade,
    overallSource: "legacy-graded",
    blockers: gradeResult.blockers,
    families: { generation: null, grading: gradeResult },
  };
}

export function legacyGradeToGenerated(
  record: TaroGradedTestRecord
): TaroGeneratedTestRecord {
  return {
    ...record,
    quality: qualityFromGrade({
      ...record.quality,
      total: record.quality.overall,
      requiresReview: record.requiresReview,
    }),
  };
}

export function makeTestFileRow(
  projectRoot: string,
  record: TaroGeneratedTestRecord,
  source?: TestFileSource
): TestFileRow {
  const testFile = normalizeGeneratedTestHistoryPath(
    projectRoot,
    record.testFile
  );
  const packagePath = toRepoPath(projectRoot, record.packagePath) ?? ".";
  return {
    schemaVersion: STORE_FILE_VERSIONS.testFiles,
    fileId: computeFileId(packagePath, testFile),
    packagePath,
    testFile,
    source: normalizeTestSource(projectRoot, source, record.recordingFile),
    firstGradedAt: record.createdAt,
  };
}

export function makeSnapshotRow(
  file: TestFileRow,
  record: TaroGeneratedTestRecord,
  metadata: {
    taroVersion: string;
    rubricVersion: number;
    contentHash: string | null;
    migrated?: boolean;
    evidence?: GradeSnapshotRow["evidence"];
  }
): GradeSnapshotRow {
  const reasons = reduceReasons(record.quality);
  return {
    schemaVersion: STORE_FILE_VERSIONS.snapshots,
    snapshotId: computeSnapshotId(
      file.fileId,
      record.createdAt,
      metadata.contentHash
    ),
    fileId: file.fileId,
    createdAt: record.createdAt,
    taroVersion: metadata.taroVersion,
    rubricVersion: metadata.rubricVersion,
    contentHash: metadata.contentHash,
    evidence:
      metadata.evidence ??
      ((metadata.migrated || file.source.kind === "recording") &&
      !reasons.some((reason) => reason.code === "code-only-query-scoring")
        ? "recording"
        : "code-only"),
    overall: record.quality.overall,
    grade: record.quality.grade,
    requiresReview: record.requiresReview,
    dimensions: combineRubricDimensions(record.quality),
    reasons,
  };
}

export function makeHistoryRecord(
  file: TestFileRow,
  snapshot: GradeSnapshotRow,
  detail?: TaroGeneratedTestRecord["quality"]
): TaroGeneratedTestRecord {
  return {
    createdAt: snapshot.createdAt,
    packagePath: file.packagePath,
    recordingFile: file.source.path,
    testFile: file.testFile,
    quality: detail ?? {
      overall: snapshot.overall,
      grade: snapshot.grade,
      overallSource: "hybrid",
      blockers: snapshot.reasons
        .filter((reason) => reason.severity === "blocker")
        .map((reason) => reason.code),
      families: { generation: null, grading: null },
    },
    requiresReview: snapshot.requiresReview,
  };
}

export async function readTestContentHash(
  projectRoot: string,
  testFile: string
): Promise<string | null> {
  try {
    return computeContentHash(await readFile(join(projectRoot, testFile)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { gradeRubric, RUBRIC_VERSION, summarizeRubric } from "#core/rubric.ts";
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

export function qualityFromScore(
  scoreResult: ScoreResult
): TaroGeneratedTestRecord["quality"] {
  return {
    overall: scoreResult.overall,
    grade: scoreResult.grade,
    ...(scoreResult.gradeCappedBy !== undefined && {
      gradeCappedBy: scoreResult.gradeCappedBy,
    }),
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
  const { dimensions, reasons } = summarizeRubric(
    record.quality,
    metadata.migrated
  );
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
    ...(record.quality.gradeCappedBy !== undefined && {
      gradeCappedBy: record.quality.gradeCappedBy,
    }),
    requiresReview: record.requiresReview,
    dimensions,
    reasons,
  };
}

export function gradeForSnapshot(
  snapshot: GradeSnapshotRow
): Pick<GradeSnapshotRow, "grade" | "gradeCappedBy"> {
  // Snapshots from before the cap can still be reused when their rubric version matches.
  if (snapshot.rubricVersion === RUBRIC_VERSION && snapshot.grade === "A") {
    const grade = gradeRubric(snapshot.overall, snapshot.reasons);
    if (grade.gradeCappedBy !== undefined) return grade;
  }
  const { grade, gradeCappedBy } = snapshot;
  return gradeCappedBy === undefined ? { grade } : { grade, gradeCappedBy };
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
    quality: {
      ...(detail ?? {
        overall: snapshot.overall,
        overallSource: "hybrid",
        blockers: snapshot.reasons
          .filter((reason) => reason.severity === "blocker")
          .map((reason) => reason.code),
        families: { generation: null, grading: null },
      }),
      ...gradeForSnapshot(snapshot),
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

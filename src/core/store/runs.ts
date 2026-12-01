import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { RUBRIC_VERSION } from "#core/rubric.ts";
import { latestSnapshotByFile } from "#core/store/grades.ts";
import { readJsonl } from "#core/store/jsonl.ts";
import { storePaths } from "#core/store/paths.ts";
import { type GradeRunRow,gradeRunRowSchema } from "#core/store/schemas.ts";
import { gradeForSnapshot } from "#core/store/snapshot.ts";
import { TARO_VERSION } from "#version.ts";

export function readGradeRuns(projectRoot: string): Promise<GradeRunRow[]> {
  return readJsonl(storePaths(projectRoot).runs, gradeRunRowSchema);
}

export async function appendGradeRun(
  projectRoot: string,
  scope: GradeRunRow["scope"],
  commit: string | null,
  createdAt: string
): Promise<void> {
  const latest = await latestSnapshotByFile(projectRoot);
  const scores: number[] = [];
  const grades = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  const reasons = new Map<string, { files: number; points: number }>();
  let cleanFiles = 0;
  let cappedFiles = 0;
  for (const snapshot of latest.values()) {
    scores.push(snapshot.overall);
    const { grade, gradeCappedBy } = gradeForSnapshot(snapshot);
    grades[grade] += 1;
    if (gradeCappedBy) cappedFiles += 1;
    const negative = new Set(
      snapshot.reasons
        .filter(({ impact }) => impact === "negative")
        .map(({ code }) => code)
    );
    if (!negative.size) cleanFiles += 1;
    for (const code of negative) {
      const counts = reasons.get(code) ?? { files: 0, points: 0 };
      counts.files += 1;
      reasons.set(code, counts);
    }
  }
  scores.sort((a, b) => a - b);
  const middle = Math.floor(scores.length / 2);
  const mean = scores.length
    ? scores.reduce((sum, score) => sum + score, 0) / scores.length
    : null;
  const median = scores.length
    ? (scores[middle]! + scores[Math.floor((scores.length - 1) / 2)]!) / 2
    : null;
  const parsed = gradeRunRowSchema.safeParse({
    schemaVersion: 1,
    runId: randomUUID(),
    createdAt,
    taroVersion: TARO_VERSION,
    rubricVersion: RUBRIC_VERSION,
    commit,
    scope,
    files: scores.length,
    mean,
    median,
    grades,
    cleanFiles,
    cappedFiles,
    reasons: Object.fromEntries(reasons),
  });
  if (!parsed.success)
    throw new Error(
      `Invalid grading run at ${parsed.error.issues[0]?.path.join(".")}.`
    );
  const path = storePaths(projectRoot).runs;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(parsed.data) + "\n");
}

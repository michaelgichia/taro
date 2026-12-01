import { appendJsonl, readJsonl, rewriteJsonl } from "#core/store/jsonl.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  gradeSnapshotRowSchema,
  testFileRowSchema,
} from "#core/store/schemas.ts";
import type { GradeSnapshotRow, TestFileRow } from "#types/store.ts";

export const HISTORY_CAP = 5;

export function readTestFiles(projectRoot: string): Promise<TestFileRow[]> {
  return readJsonl(storePaths(projectRoot).testFiles, testFileRowSchema);
}

export function readSnapshots(
  projectRoot: string
): Promise<GradeSnapshotRow[]> {
  return readJsonl(storePaths(projectRoot).snapshots, gradeSnapshotRowSchema);
}

export async function upsertTestFiles(
  projectRoot: string,
  incoming: TestFileRow[]
): Promise<void> {
  const previous = await readTestFiles(projectRoot);
  const byId = new Map(previous.map((row) => [row.fileId, row]));
  for (const row of incoming) {
    const existing = byId.get(row.fileId);
    byId.set(
      row.fileId,
      testFileRowSchema.parse({
        ...existing,
        ...row,
        firstGradedAt:
          existing && existing.firstGradedAt < row.firstGradedAt
            ? existing.firstGradedAt
            : row.firstGradedAt,
      })
    );
  }
  const next = [...byId.values()].sort((left, right) =>
    left.fileId.localeCompare(right.fileId)
  );
  if (JSON.stringify(previous) !== JSON.stringify(next)) {
    await rewriteJsonl(storePaths(projectRoot).testFiles, next);
  }
}

export function upsertTestFile(
  projectRoot: string,
  row: TestFileRow
): Promise<void> {
  return upsertTestFiles(projectRoot, [row]);
}

export function trimHistory(
  rows: readonly GradeSnapshotRow[],
  cap = HISTORY_CAP
): GradeSnapshotRow[] {
  const unique = new Map(rows.map((row) => [row.snapshotId, row]));
  const newestFirst = [...unique.values()].sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) ||
      right.snapshotId.localeCompare(left.snapshotId)
  );
  const counts = new Map<string, number>();
  return newestFirst
    .filter((row) => {
      const count = counts.get(row.fileId) ?? 0;
      if (count >= cap) return false;
      counts.set(row.fileId, count + 1);
      return true;
    })
    .reverse();
}

export async function appendSnapshots(
  projectRoot: string,
  incoming: GradeSnapshotRow[]
): Promise<void> {
  if (!incoming.length) return;
  const path = storePaths(projectRoot).snapshots;
  const previous = await readSnapshots(projectRoot);
  const rows = incoming.map((row) => gradeSnapshotRowSchema.parse(row));
  const retained = trimHistory([...previous, ...rows]);
  const isAppend =
    retained.length === previous.length + rows.length &&
    previous.every((row, index) => retained[index] === row);
  if (isAppend) {
    await appendJsonl(path, retained.slice(previous.length));
  } else {
    await rewriteJsonl(path, retained);
  }
}

export async function latestSnapshotByFile(
  projectRoot: string
): Promise<Map<string, GradeSnapshotRow>> {
  const rows = trimHistory(await readSnapshots(projectRoot), 1);
  return new Map(rows.map((row) => [row.fileId, row]));
}

export async function historyForFile(
  projectRoot: string,
  fileId: string
): Promise<GradeSnapshotRow[]> {
  return trimHistory(
    (await readSnapshots(projectRoot)).filter((row) => row.fileId === fileId)
  );
}

import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { runGradeBatch } from "#cli/commands/grade-batch.ts";
import { RUBRIC_VERSION } from "#core/rubric.ts";
import { appendSnapshots, readSnapshots } from "#core/store/grades.ts";
import { computeSnapshotId } from "#core/store/ids.ts";
import { migrateLegacyState } from "#core/store/migrate.ts";
import { storePaths } from "#core/store/paths.ts";
import { buildReportData } from "#report/build-data.ts";
import { validateReportData } from "#report/schema.ts";

const fixtures = new URL("../../../tests/fixtures/", import.meta.url);
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "taro-report-"));
  await cp(new URL("sample-app/", fixtures), root, {
    recursive: true,
    filter: (path) => basename(path) !== ".taro",
  });
  const paths = storePaths(root);
  await mkdir(paths.root);
  await cp(
    new URL("state/v2-absolute-paths.json", fixtures),
    paths.legacyState
  );
  await migrateLegacyState(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("reports migrated history, current baselines and the recorded suite trend", async () => {
  const migrated = await buildReportData(root);
  expect(migrated.meta.packageName).toBe("sample-app");
  expect(migrated.summary).toMatchObject({ gradedCount: 2, rtlTestCount: 2 });
  expect(migrated.files.map(({ testFile }) => testFile)).toEqual([
    "src/components/tests/Form.test.tsx",
    "src/components/tests/Greeting.test.tsx",
  ]);
  expect(migrated.ungraded).toEqual([]);
  for (const file of migrated.files) {
    expect(file.history.map((point) => point.rubricVersion)).toEqual([1, 1]);
    expect(file.delta).toBe(
      file.history[1]!.overall - file.history[0]!.overall
    );
    expect(file.baseline).toBeNull();
  }

  await runGradeBatch(
    {
      selection: { kind: "all" },
      minScore: null,
      ratchet: false,
      updateBaseline: true,
      force: false,
      format: "text",
      write: true,
      concurrency: 2,
    },
    root
  );
  const report = await buildReportData(root);
  for (const file of report.files) {
    expect(file.history.map((point) => point.rubricVersion)).toEqual([
      1,
      1,
      RUBRIC_VERSION,
    ]);
    expect(file.delta).toBeNull();
    expect(file.baseline).toBe(file.overall);
  }
  expect(migrated.runs).toEqual([]);
  expect(report.runs).toMatchObject([
    { rubricVersion: RUBRIC_VERSION, files: 2 },
  ]);
  expect(report.summary.mean).toBe(
    (report.files[0]!.overall + report.files[1]!.overall) / 2
  );
});

it("preserves report values in separate validated JSON", async () => {
  const data = await buildReportData(root);
  data.meta.packageName = "</ScRiPt><img src='https://example.com' />";

  expect(validateReportData(JSON.parse(JSON.stringify(data)))).toEqual(
    JSON.parse(JSON.stringify(data))
  );
});

it("does not turn retained snapshots into suite runs", async () => {
  const reference = (await readSnapshots(root))[0]!;
  await appendSnapshots(
    root,
    (
      [
        ["2026-01-02T09:00:00.000Z", 70, "C"],
        ["2026-01-03T09:00:00.000Z", 80, "B"],
      ] as const
    ).map(([createdAt, overall, grade]) => ({
      ...reference,
      snapshotId: computeSnapshotId(reference.fileId, createdAt, null),
      createdAt,
      overall,
      grade,
      rubricVersion: 2,
    }))
  );
  const report = await buildReportData(root);
  expect(report.runs).toEqual([]);
  expect(
    report.files
      .find(({ fileId }) => fileId === reference.fileId)
      ?.history.slice(-2)
  ).toEqual([
    { createdAt: "2026-01-02T09:00:00.000Z", rubricVersion: 2, overall: 70 },
    { createdAt: "2026-01-03T09:00:00.000Z", rubricVersion: 2, overall: 80 },
  ]);
});

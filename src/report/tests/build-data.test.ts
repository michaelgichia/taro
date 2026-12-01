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
import { renderReport } from "#report/template.ts";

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

it("reports migrated history, current baselines and separate rubric trend points", async () => {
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
  expect(
    new Set(report.summary.trend.map((point) => point.rubricVersion))
  ).toEqual(new Set([1, RUBRIC_VERSION]));
  expect(report.summary.mean).toBe(
    (report.files[0]!.overall + report.files[1]!.overall) / 2
  );
});

it("preserves report values without letting embedded JSON terminate its script", async () => {
  const data = await buildReportData(root);
  data.meta.packageName = "</ScRiPt><img src='https://example.com' />";

  const html = renderReport(data);
  expect(html).not.toContain(data.meta.packageName);
  const embedded = html.match(/id="taro-data">([\s\S]+?)<\/script>/u);
  expect(JSON.parse(embedded![1]!)).toEqual(data);
});

it("counts distinct files and uses their latest score for each week and rubric", async () => {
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
  expect(report.summary.trend).toEqual([
    { week: "2025-12-29", rubricVersion: 1, mean: 72, fileCount: 2 },
    { week: "2025-12-29", rubricVersion: 2, mean: 80, fileCount: 1 },
  ]);
});

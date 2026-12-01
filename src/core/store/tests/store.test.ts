import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { RUBRIC_VERSION } from "#core/rubric.ts";
import { safeParseTaroState } from "#core/state.validation.ts";
import { raiseBaseline, readBaseline } from "#core/store/baseline.ts";
import { readGradeDetails, writeGradeDetails } from "#core/store/details.ts";
import { ensureStoreGitFiles } from "#core/store/gitfiles.ts";
import {
  appendSnapshots,
  historyForFile,
  latestSnapshotByFile,
  readTestFiles,
  upsertTestFile,
} from "#core/store/grades.ts";
import {
  computeContentHash,
  computeFileId,
  computeSnapshotId,
} from "#core/store/ids.ts";
import { appendJsonl, readJsonl, rewriteJsonl } from "#core/store/jsonl.ts";
import { readManifest, touchManifest } from "#core/store/manifest.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  readPackageProfiles,
  writePackageProfiles,
} from "#core/store/profile.ts";
import { readScanCache, writeScanCache } from "#core/store/scan-cache.ts";
import { gradeSnapshotRowSchema } from "#core/store/schemas.ts";
import { gradeForSnapshot } from "#core/store/snapshot.ts";
import type { GradeSnapshotRow, TestFileRow } from "#types/store.ts";

let root: string;
const date = "2026-11-30T12:00:00.000Z";
const testFile = "src/App.test.tsx";
const fileId = computeFileId(".", testFile);
const fixture = new URL(
  "../../../../tests/fixtures/state/v2-absolute-paths.json",
  import.meta.url
);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "taro-store-test-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("store paths and IDs", () => {
  it("uses stable package-local paths and content hashes", () => {
    const paths = storePaths(root);
    expect(paths.testFiles).toBe(join(root, ".taro", "grades", "files.jsonl"));
    expect(paths.scanFile(".", "conventions")).toBe(
      join(root, ".taro", "cache", "scan", "_root", "conventions.json")
    );
    expect(paths.scanFile("apps/admin", "renderTargets")).toBe(
      join(root, ".taro", "cache", "scan", "apps__admin", "render-targets.json")
    );
    expect(computeFileId(".", testFile)).toMatch(/^[a-f0-9]{12}$/);
    expect(computeFileId("apps/admin", testFile)).not.toBe(fileId);
    const hash = computeContentHash(Buffer.from("hello"));
    expect(hash).toBe(
      "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    expect(computeSnapshotId(fileId, date, hash)).toHaveLength(16);
    expect(computeSnapshotId(fileId, date, hash)).not.toBe(
      computeSnapshotId(fileId, date, null)
    );
  });
});

describe("store JSON Lines", () => {
  it("adds complete lines and reports malformed rows", async () => {
    const path = storePaths(root).snapshots;
    await rewriteJsonl(path, [1, { invalid: 2 }]);
    await appendJsonl(path, [3]);
    const warn = vi.fn();

    expect(await readJsonl(path, z.number(), warn)).toEqual([1, 3]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      "[taro] Skipping malformed snapshots.jsonl line 2."
    );
    expect(await readFile(path, "utf8")).toBe('1\n{"invalid":2}\n3\n');
  });
});

describe("grade rows and details", () => {
  const file: TestFileRow = {
    schemaVersion: 1,
    fileId,
    packagePath: ".",
    testFile,
    source: { kind: "none", path: null },
    firstGradedAt: date,
  };
  function snapshot(second: number): GradeSnapshotRow {
    const createdAt = date.replace(
      ":00.000Z",
      `:${String(second).padStart(2, "0")}.000Z`
    );
    return {
      schemaVersion: 1,
      fileId,
      snapshotId: computeSnapshotId(fileId, createdAt, null),
      createdAt,
      rubricVersion: 1,
      taroVersion: "1.7.1",
      contentHash: null,
      evidence: "code-only",
      overall: 80 + second,
      grade: "B",
      requiresReview: false,
      dimensions: {
        queries: 90,
        assertions: 80,
        structure: 85,
        boundaries: 70,
      },
      reasons: [],
    };
  }

  it("parses a snapshot that predates the optional grade cap", () => {
    const row = snapshot(1);
    const parsed = gradeSnapshotRowSchema.parse(row);
    expect(parsed).toStrictEqual(row);
    expect(parsed).not.toHaveProperty("gradeCappedBy");
  });

  it("projects a reused current snapshot's cap without changing older rubric grades", () => {
    const row: GradeSnapshotRow = {
      ...snapshot(1),
      overall: 95,
      grade: "A",
      reasons: [
        {
          code: "layout-coupled-selectors",
          dimension: "queries",
          impact: "negative",
          severity: "blocker",
          weight: 20,
        },
      ],
    };
    expect(gradeForSnapshot(row)).toStrictEqual({ grade: "A" });
    expect(
      gradeForSnapshot({ ...row, rubricVersion: RUBRIC_VERSION })
    ).toStrictEqual({ grade: "B", gradeCappedBy: "layout-coupled-selectors" });
  });

  it("updates a source, preserves the first grade date, and keeps five unique snapshots", async () => {
    await upsertTestFile(root, file);
    const source = { kind: "component", path: "src/App.tsx" } as const;
    await upsertTestFile(root, {
      ...file,
      source,
      firstGradedAt: "2026-12-01T12:00:00.000Z",
    });
    expect(await readTestFiles(root)).toEqual([{ ...file, source }]);
    await appendSnapshots(root, [0, 1, 2, 3, 4, 5, 6].map(snapshot));
    await appendSnapshots(root, [snapshot(6)]);
    expect(
      (await historyForFile(root, fileId)).map((row) => row.overall)
    ).toEqual([82, 83, 84, 85, 86]);
    expect((await latestSnapshotByFile(root)).get(fileId)?.overall).toBe(86);
  });

  it("stores full details for the current snapshot in the cache", async () => {
    const state = safeParseTaroState(
      JSON.parse(await readFile(fixture, "utf8"))
    );
    if (!state.success) throw state.error;
    const details = {
      snapshotId: snapshot(0).snapshotId,
      quality: state.data.generatedTests[0]!.quality,
    };
    expect(await readGradeDetails(root, fileId)).toBeNull();
    await writeGradeDetails(root, fileId, details);
    expect(await readGradeDetails(root, fileId)).toEqual({
      schemaVersion: 1,
      ...details,
    });
  });
});

describe("manifest and baseline", () => {
  it("updates the manifest timestamp and preserves its creation timestamp", async () => {
    expect(await readManifest(root)).toBeNull();
    await touchManifest(root, date);
    const later = "2026-12-01T12:00:00.000Z";
    await touchManifest(root, later);
    expect(await readManifest(root)).toMatchObject({
      schemaVersion: 3,
      createdAt: date,
      updatedAt: later,
    });
  });

  it("raises the score floor, allowing a lower score only when forced", async () => {
    const entries = (overall: number) => ({ [fileId]: { testFile, overall } });
    await raiseBaseline(root, entries(81), 2);
    await raiseBaseline(root, entries(80), 2);
    expect((await readBaseline(root))?.entries[fileId]?.overall).toBe(81);
    await raiseBaseline(root, entries(80), 2, { force: true });
    expect((await readBaseline(root))?.entries[fileId]?.overall).toBe(80);
    await expect(raiseBaseline(root, entries(82), 3)).rejects.toThrow(
      "Baseline was written with rubric v2"
    );
  });
});

describe("profile, scan cache, and Git files", () => {
  it("round-trips independent profile and scan files", async () => {
    const state = safeParseTaroState(
      JSON.parse(await readFile(fixture, "utf8"))
    );
    if (!state.success) throw state.error;
    const profile = state.data.packages["."]!;
    await writePackageProfiles(root, {
      ".": { ...profile, rtlTestFileCount: 2 },
    });
    expect((await readPackageProfiles(root))?.packages["."]).toMatchObject({
      packagePath: ".",
      rtlTestFileCount: 2,
    });
    expect((await readPackageProfiles(root))?.packages["."]).not.toHaveProperty(
      "conventions"
    );
    expect(await readScanCache(root, ".")).toBeNull();
    await writeScanCache(root, profile, state.data.mockStore);
    expect(await readScanCache(root, ".")).toMatchObject({
      conventions: profile.conventions,
      boundaryProfiles: [],
    });
    await access(storePaths(root).scanFile(".", "mockTargets"));
    await rm(storePaths(root).scanFile(".", "conventions"));
    expect(await readScanCache(root, ".")).toBeNull();
  });

  it("preserves existing Git policy and inserts missing lines only once", async () => {
    await ensureStoreGitFiles(root);
    const { gitignore, gitattributes } = storePaths(root);
    await writeFile(
      gitignore,
      (await readFile(gitignore, "utf8")) + "user-data/\n"
    );
    await ensureStoreGitFiles(root);
    expect(
      (await readFile(gitignore, "utf8"))
        .split("\n")
        .filter((line) => line === "cache/")
    ).toHaveLength(1);
    expect(await readFile(gitignore, "utf8")).toContain("user-data/\n");
    expect(await readFile(gitattributes, "utf8")).toBe(
      "grades/*.jsonl merge=union\n"
    );
  });
});

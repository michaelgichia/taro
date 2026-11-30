import { execFile } from "node:child_process";
import {
  access,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type GradedFile, runGradeBatch } from "#cli/commands/grade-batch.ts";
import { evaluateGradeGate } from "#cli/commands/grade-gates.ts";
import type { GradeOptions } from "#cli/commands/public-grade.ts";
import { createPathMatcher } from "#core/path-globs.ts";
import { readSnapshots } from "#core/store/grades.ts";
import { storePaths } from "#core/store/paths.ts";
import { classifyTestSource } from "#core/test-discovery.ts";

const run = promisify(execFile);
const sample = new URL(
  "../../../../tests/fixtures/sample-app/",
  import.meta.url
);
const sampleForm = "src/components/tests/Form.test.tsx";
let root: string;
const all: GradeOptions = {
  selection: { kind: "all" },
  minScore: null,
  ratchet: false,
  updateBaseline: false,
  force: false,
  format: "json",
  write: true,
  concurrency: 2,
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "taro-grade-batch-"));
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("RTL discovery", () => {
  it("recognizes direct RTL imports and recorded render helpers", () => {
    const file = "/project/src/components/tests/App.test.tsx";
    expect(
      classifyTestSource(
        'const { render } = require("@testing-library/react");',
        file,
        "/project"
      )
    ).toBe("rtl");
    expect(
      classifyTestSource(
        'import type { RenderResult } from "@testing-library/react";',
        file,
        "/project"
      )
    ).toBe("other");
    expect(
      classifyTestSource(
        '// import { render } from "@testing-library/react";\nimport { test } from "@playwright/test";',
        file,
        "/project"
      )
    ).toBe("other");
    expect(
      classifyTestSource(
        'import { renderApp as render } from "../../render";',
        file,
        "/project",
        [
          {
            name: "renderApp",
            importKind: "named",
            importPath: "./render",
            sourceTestFile: "src/Example.test.tsx",
            usageCount: 1,
            usesWithin: false,
          },
        ]
      )
    ).toBe("rtl");
  });

  it("matches package-relative globs with exclusions", () => {
    const matches = createPathMatcher([
      "src/**/*.test.tsx",
      "!src/generated/**",
    ]);
    expect(matches("src/components/tests/Form.test.tsx")).toBe(true);
    expect(matches("src/generated/Item.test.tsx")).toBe(false);
    expect(matches("tools/External.test.tsx")).toBe(false);
  });
});

describe("bulk grading", () => {
  it("reuses unchanged rows and applies package ignore patterns", async () => {
    await cp(sample, root, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    expect((await runGradeBatch(all, root)).summary).toMatchObject({
      graded: 2,
      unchanged: 0,
    });
    const before = await readSnapshots(root);
    expect((await runGradeBatch(all, root)).summary).toMatchObject({
      graded: 0,
      unchanged: 2,
    });
    expect(await readSnapshots(root)).toEqual(before);

    await writeFile(
      storePaths(root).overrides,
      JSON.stringify({ grade: { ignore: ["**/Form.test.tsx"] } })
    );
    const ignored = await runGradeBatch(all, root);
    expect(ignored.files.map((file) => file.testFile)).toEqual([
      "src/components/tests/Greeting.test.tsx",
    ]);
  });

  it("rejects Git metadata linked outside the package when saving grades", async () => {
    const project = join(root, "sample-app");
    await cp(sample, project, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    const paths = storePaths(project);
    const external = join(root, "neighbor.gitignore");
    await mkdir(paths.root);
    await writeFile(external, "private-fixture/\n");
    await symlink(external, paths.gitignore, "file");

    await expect(
      runGradeBatch({ ...all, write: false }, project)
    ).resolves.toMatchObject({ summary: { graded: 2 } });
    await expect(runGradeBatch(all, project)).rejects.toThrow(
      /outside the package root/u
    );
    expect((await lstat(paths.gitignore)).isSymbolicLink()).toBe(true);
    expect(await readFile(external, "utf8")).toBe("private-fixture/\n");
    expect(await readSnapshots(project)).toEqual([]);
  });

  it("uses package-local state when invoked from a workspace root", async () => {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({
        name: "workspace",
        workspaces: ["packages/*", "!packages/excluded"],
      })
    );
    const app = join(root, "packages", "app");
    const excluded = join(root, "packages", "excluded");
    await cp(sample, app, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    await cp(sample, excluded, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    const result = await runGradeBatch(all, root);
    expect(result.files.map((file) => file.packagePath)).toEqual([
      "packages/app",
      "packages/app",
    ]);
    expect(result.files.map((file) => file.testFile)).toContain(
      `packages/app/${sampleForm}`
    );
    expect(await readSnapshots(app)).toHaveLength(2);
    await expect(access(storePaths(root).root)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(access(storePaths(excluded).root)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("intersects Git changes with discovered RTL and leaves the tree clean", async () => {
    await cp(sample, root, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    const git = (...args: string[]) => run("git", args, { cwd: root });
    const commit = (name: string) =>
      git(
        "-c",
        "user.name=Taro tests",
        "-c",
        "user.email=tests@example.test",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "-m",
        name
      );
    await git("init", "--quiet", "-b", "main");
    await git("add", ".");
    await commit("Fixture");
    await git("switch", "-c", "feature");
    for (const path of [sampleForm, "e2e/login.spec.ts"]) {
      const fullPath = join(root, path);
      await writeFile(
        fullPath,
        (await readFile(fullPath, "utf8")) + "\n// edited\n"
      );
    }
    await git("add", ".");
    await commit("Change two specs");
    const options: GradeOptions = {
      ...all,
      selection: { kind: "changed", baseRef: "main" },
      write: false,
    };
    expect(
      (await runGradeBatch(options, root)).files.map((file) => file.testFile)
    ).toEqual([sampleForm]);
    expect((await git("status", "--porcelain")).stdout).toBe("");
    await expect(
      runGradeBatch(
        { ...options, selection: { kind: "changed", baseRef: "missing" } },
        root
      )
    ).rejects.toThrow();
  });

  it("does not write grade metadata when reading a fresh package", async () => {
    await cp(sample, root, {
      recursive: true,
      filter: (path) => basename(path) !== ".taro",
    });
    const result = await runGradeBatch({ ...all, write: false }, root);
    expect(result.files).toHaveLength(2);
    await expect(access(storePaths(root).root)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

it("fails even one point below baseline and permits a missing baseline", () => {
  const file: GradedFile = {
    fileId: "012345abcdef",
    testFile: "Example.test.tsx",
    packagePath: ".",
    overall: 79,
    grade: "C",
    status: "graded",
    requiresReview: false,
    evidence: "code-only",
    previousOverall: null,
    previousRubricVersion: null,
    delta: null,
    baseline: 80,
    reasons: [],
    dimensions: { queries: 80, assertions: 78, structure: 79, boundaries: 80 },
  };
  const gate = { minScore: null, ratchet: true };
  expect(evaluateGradeGate(file, gate)).toMatchObject({
    baseline: 80,
    current: 79,
    delta: -1,
    regressedFromBaseline: true,
  });
  expect(evaluateGradeGate({ ...file, baseline: 79 }, gate)).toBeNull();
  expect(evaluateGradeGate({ ...file, baseline: null }, gate)).toBeNull();
  expect(
    evaluateGradeGate({ ...file, baseline: null }, { ...gate, minScore: 80 })
  ).toMatchObject({ belowMinimum: true });
});

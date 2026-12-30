import { readdir, readFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";

import { z } from "zod";

import { createPathMatcher } from "#core/path-globs.ts";
import type { taroOverridesSchema } from "#core/state.validation.ts";
import { toRepoPath } from "#core/state-paths.ts";
import { readStoreText } from "#core/store/io.ts";
import { readJsonl, rewriteJsonl } from "#core/store/jsonl.ts";
import { storePaths } from "#core/store/paths.ts";
import { type SourceRow, sourceRowSchema } from "#core/store/schemas.ts";
import { isTestFilePath } from "#core/test-discovery.ts";
import type { TestFileRow } from "#types/store.ts";

const defaultInclude = ["src/**/*.{ts,tsx,js,jsx}"];
const ignoredDirectories = new Set([
  ".git",
  ".taro",
  ".next",
  "node_modules",
  "coverage",
  "dist",
  "build",
  "tests",
  "__tests__",
  "mocks",
  "__mocks__",
]);
type SourcesConfig = z.infer<typeof taroOverridesSchema>["sources"];
type LineCoverage = Pick<SourceRow, "coveredLines" | "coverable">;

export function countSourceLines(text: string): number {
  if (text === "") return 0;
  const lines = text.split(/\r\n|\n|\r/u);
  return lines.length - Number(lines.at(-1) === "");
}

const coverageSchema = z.record(
  z.string(),
  z.object({
    path: z.string(),
    statementMap: z.record(
      z.string(),
      z.object({ start: z.object({ line: z.number().int().positive() }) })
    ),
    s: z.record(z.string(), z.number().int().nonnegative()),
  })
);

async function readCoverage(projectRoot: string, path?: string) {
  const contents = await readStoreText(
    resolve(projectRoot, path ?? "coverage/coverage-final.json")
  );
  if (contents === null) {
    if (path !== undefined) throw new Error(`Coverage file not found: ${path}`);
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch {
    throw new Error("Invalid Istanbul coverage JSON.");
  }
  const parsed = coverageSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid Istanbul coverage at ${issue?.path.join(".")}: ${issue?.message}`
    );
  }
  const result = new Map<string, LineCoverage>();
  for (const entry of Object.values(parsed.data)) {
    const source = toRepoPath(projectRoot, resolve(projectRoot, entry.path));
    if (!source) continue;
    const lines = new Map<number, boolean>();
    for (const [id, { start }] of Object.entries(entry.statementMap)) {
      const hits = entry.s[id];
      if (hits === undefined)
        throw new Error(
          `Istanbul coverage has no hit count for statement ${id} in ${source}.`
        );
      lines.set(start.line, Boolean(lines.get(start.line) || hits > 0));
    }
    result.set(source, {
      coverable: lines.size,
      coveredLines: [...lines.values()].filter(Boolean).length,
    });
  }
  return result;
}

async function sourcePaths(projectRoot: string, config: SourcesConfig) {
  const include = createPathMatcher(config?.include ?? defaultInclude);
  const ignore = createPathMatcher(config?.ignore ?? []);
  const sources: string[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(join(projectRoot, directory), {
      withFileTypes: true,
    });
    if (
      directory &&
      entries.some((entry) => entry.isFile() && entry.name === "package.json")
    )
      return;
    for (const entry of entries) {
      const path = posix.join(directory, entry.name);
      if (ignore(path)) continue;
      if (
        entry.isDirectory() &&
        !ignoredDirectories.has(entry.name) &&
        !entry.name.startsWith(".")
      ) {
        await walk(path);
      } else if (
        entry.isFile() &&
        include(path) &&
        /\.[jt]sx?$/u.test(path) &&
        !/\.(?:d\.ts|stor(?:y|ies)\.[jt]sx?|mock\.[jt]sx?)$/u.test(path) &&
        !isTestFilePath(path)
      ) {
        sources.push(path);
      }
    }
  }
  await walk("");
  return sources.sort();
}

function linkTests(paths: string[], tests: TestFileRow[]) {
  const sources = new Set(paths);
  const byStem = new Map(
    paths.map((path) => [path.replace(/\.[jt]sx?$/u, ""), path])
  );
  const links = new Map<
    string,
    { testFileIds: string[]; link: "declared" | "name" }
  >();
  for (const test of tests) {
    const testStem = test.testFile.replace(/\.(?:test|spec)\.[jt]sx?$/u, "");
    const declared = test.source.path !== null && sources.has(test.source.path);
    const source = declared
      ? test.source.path
      : (byStem.get(testStem) ??
        byStem.get(
          testStem
            .replace(/(?:^|\/)(?:tests|__tests__)\//u, "/")
            .replace(/^\//u, "")
        ));
    if (!source) continue;
    const current = links.get(source) ?? { testFileIds: [], link: "name" };
    current.testFileIds.push(test.fileId);
    if (declared) current.link = "declared";
    links.set(source, current);
  }
  return links;
}

export async function writeSourceRows(params: {
  projectRoot: string;
  config: SourcesConfig;
  coveragePath?: string;
  tests: TestFileRow[];
  churn?: Map<string, number>;
}) {
  const { projectRoot, config, coveragePath, tests, churn } = params;
  const [paths, coverage] = await Promise.all([
    sourcePaths(projectRoot, config),
    readCoverage(projectRoot, coveragePath),
  ]);
  const links = linkTests(paths, tests);
  const rows: SourceRow[] = [];
  // Bound the number of files held open by a large suite.
  for (let start = 0; start < paths.length; start += 100) {
    const batch = await Promise.all(
      paths.slice(start, start + 100).map(async (path) => {
        const source = await readFile(join(projectRoot, path), "utf8");
        const parsed = sourceRowSchema.safeParse({
          schemaVersion: 1,
          path,
          lines: countSourceLines(source),
          testFileIds: [],
          ...links.get(path),
          ...coverage?.get(path),
          churn90d: churn ? (churn.get(path) ?? 0) : undefined,
        });
        if (!parsed.success)
          throw new Error(`Invalid source evidence for ${path}.`);
        return parsed.data;
      })
    );
    rows.push(...batch);
  }
  await rewriteJsonl(storePaths(projectRoot).sources, rows);
  return {
    testLines: tests.reduce((sum, file) => sum + (file.lines ?? 0), 0),
    sourceLines: rows.reduce((sum, file) => sum + file.lines, 0),
    sourceFiles: rows.length,
    sourceFilesWithoutTest: rows.filter((file) => !file.testFileIds.length)
      .length,
    ...(coverage && {
      coverable: rows.reduce((sum, file) => sum + (file.coverable ?? 0), 0),
      coveredLines: rows.reduce(
        (sum, file) => sum + (file.coveredLines ?? 0),
        0
      ),
    }),
  };
}

export function readSources(projectRoot: string): Promise<SourceRow[]> {
  return readJsonl(storePaths(projectRoot).sources, sourceRowSchema);
}

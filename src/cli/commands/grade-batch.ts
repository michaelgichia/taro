import { existsSync } from "node:fs";
import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cwd } from "node:process";

import { z } from "zod";

import { formatGradeResult } from "#cli/commands/grade-format.ts";
import {
  assertCompatibleBaseline,
  evaluateGradeGate,
  type GradeGateFailure,
} from "#cli/commands/grade-gates.ts";
import { scoreExistingTest } from "#cli/commands/grade-runner.ts";
import type { GradeOptions } from "#cli/commands/public-grade.ts";
import {
  findGitRoot,
  gitSourceChurn,
  gitTestCreationDates,
  listGitChangedPaths,
  normalizedGitOrigin,
  shortGitCommit,
} from "#core/git-paths.ts";
import { resolveTaroPackageScope } from "#core/package-root.ts";
import { createPathMatcher } from "#core/path-globs.ts";
import { REASON_CATALOG } from "#core/reason-catalog.ts";
import {
  hasTraceableDimensions,
  roundRubricDimensions,
  RUBRIC_VERSION,
} from "#core/rubric.ts";
import { taroOverridesSchema } from "#core/state.validation.ts";
import {
  findBestPackageProfile,
  normalizeGeneratedTestHistoryPath,
  toRepoPath,
} from "#core/state-paths.ts";
import { raiseBaseline, readBaseline } from "#core/store/baseline.ts";
import { writeGradeDetails } from "#core/store/details.ts";
import { ensureStoreGitFiles } from "#core/store/gitfiles.ts";
import {
  appendSnapshots,
  latestSnapshotByFile,
  readTestFiles,
  upsertTestFiles,
} from "#core/store/grades.ts";
import { computeContentHash } from "#core/store/ids.ts";
import { readStoreJson } from "#core/store/io.ts";
import { touchManifest } from "#core/store/manifest.ts";
import { migrateStateIfNeeded } from "#core/store/migrate.ts";
import { checkGradeStorePaths, storePaths } from "#core/store/paths.ts";
import { readPackageProfiles } from "#core/store/profile.ts";
import { appendGradeRun } from "#core/store/runs.ts";
import { projectIdentitySchema } from "#core/store/schemas.ts";
import {
  gradeForSnapshot,
  makeSnapshotRow,
  makeTestFileRow,
  qualityFromScore,
} from "#core/store/snapshot.ts";
import { countSourceLines, writeSourceRows } from "#core/store/sources.ts";
import { serializeStoreWrite } from "#core/store/state-compatibility.ts";
import {
  findTestFiles,
  findWorkspacePackages,
  isTestFilePath,
  readRtlTest,
} from "#core/test-discovery.ts";
import type { TaroGeneratedTestRecord } from "#types/state.ts";
import type {
  GradeSnapshotRow,
  SnapshotReason,
  TestFileRow,
} from "#types/store.ts";
import { TARO_VERSION } from "#version.ts";

export type GradedFile = Pick<
  GradeSnapshotRow,
  | "fileId"
  | "overall"
  | "grade"
  | "gradeCappedBy"
  | "requiresReview"
  | "dimensions"
  | "evidence"
> & {
  testFile: string;
  packagePath: string;
  status: "graded" | "unchanged";
  previousOverall: number | null;
  previousRubricVersion: number | null;
  delta: number | null;
  baseline: number | null;
  reasons: Array<SnapshotReason & { message: string }>;
};

export type GradeBatchResult = {
  rubricVersion: number;
  taroVersion: string;
  summary: {
    graded: number;
    unchanged: number;
    improved: number;
    regressed: number;
    compared: number;
    new: number;
    gate: "passed" | "failed";
  };
  files: GradedFile[];
  failures: GradeGateFailure[];
};

type ParsedTest = { absolutePath: string; code: Buffer };
type NewGrade = {
  file: TestFileRow;
  snapshot: GradeSnapshotRow;
  quality: TaroGeneratedTestRecord["quality"];
};

const BATCH_SIZE = 100;
const projectPackageSchema = z.object({ name: z.string().min(1) });

async function readProjectIdentity(root: string, gitRoot: string | null) {
  const content = await readFile(resolve(root, "package.json"), "utf8").catch(
    (error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  );
  if (!content) return undefined;
  const pkg = projectPackageSchema.safeParse(JSON.parse(content));
  if (!pkg.success) return undefined;
  const project = projectIdentitySchema.safeParse({
    name: pkg.data.name,
    repo: gitRoot ? await normalizedGitOrigin(root) : undefined,
    root: gitRoot ? (toRepoPath(gitRoot, root) ?? ".") : undefined,
  });
  if (!project.success) throw new Error("Invalid Taro project identity.");
  return project.data;
}

async function writeTestMetadata(
  root: string,
  tests: ParsedTest[],
  dates?: Map<string, string>
): Promise<TestFileRow[]> {
  const active = new Map(
    tests.map(({ absolutePath, code }) => [
      normalizeGeneratedTestHistoryPath(root, absolutePath),
      countSourceLines(code.toString("utf8")),
    ])
  );
  const rows = (await readTestFiles(root)).flatMap((row) => {
    const lines = active.get(row.testFile);
    return lines === undefined
      ? []
      : [{ ...row, lines, createdAt: dates?.get(row.testFile) }];
  });
  await upsertTestFiles(root, rows);
  return rows;
}

async function mapConcurrent<Input, Output>(
  inputs: Input[],
  concurrency: number,
  map: (value: Input) => Promise<Output>
): Promise<Output[]> {
  const output = new Array<Output>(inputs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, inputs.length) }, async () => {
      while (next < inputs.length) {
        const index = next++;
        output[index] = await map(inputs[index]!);
      }
    })
  );
  return output;
}

async function selectCandidates(
  directory: string,
  options: GradeOptions
): Promise<{ outputRoot: string; groups: Map<string, Set<string>> }> {
  const { selection } = options;
  const scope = await resolveTaroPackageScope(directory);
  const gitRoot =
    selection.kind === "changed"
      ? await findGitRoot(directory)
      : await findGitRoot(directory).catch(() => scope.root);
  const groups = new Map<string, Set<string>>();
  function add(root: string, files: string[]) {
    const group = groups.get(root) ?? new Set<string>();
    for (const file of files) group.add(file);
    groups.set(root, group);
  }
  async function addDirectory(path: string) {
    const owner = await resolveTaroPackageScope(path, directory);
    if (owner.workspacePatterns === null) {
      add(owner.root, await findTestFiles(path, { packageRoot: owner.root }));
      return;
    }
    const members = await findWorkspacePackages(
      owner.root,
      createPathMatcher(owner.workspacePatterns)
    );
    for (const member of members) {
      const memberScope = await resolveTaroPackageScope(member);
      if (memberScope.workspacePatterns !== null) continue;
      if (path !== owner.root && !toRepoPath(path, member)) continue;
      add(member, await findTestFiles(member, { packageRoot: member }));
    }
  }
  if (selection.kind === "all") {
    await addDirectory(scope.root);
  } else {
    const paths =
      selection.kind === "changed"
        ? await listGitChangedPaths(gitRoot, selection.baseRef)
        : selection.paths.map((path) => resolve(directory, path));
    for (const requested of paths) {
      const actual = await realpath(requested).catch((error) => {
        if (selection.kind === "changed" && error.code === "ENOENT")
          return null;
        throw error;
      });
      if (!actual) continue;
      if (selection.kind === "changed" && !toRepoPath(gitRoot, actual))
        continue;
      if ((await stat(actual)).isDirectory()) {
        await addDirectory(actual);
      } else if (isTestFilePath(actual, false)) {
        const owner = await resolveTaroPackageScope(actual, directory);
        if (owner.workspacePatterns === null) add(owner.root, [actual]);
      }
    }
  }
  if (
    groups.size === 0 &&
    scope.workspacePatterns === null &&
    (options.ratchet || options.write)
  )
    add(scope.root, []);
  return { outputRoot: gitRoot, groups };
}

function outputFile(params: {
  row: GradeSnapshotRow;
  previous: GradeSnapshotRow | undefined;
  testFile: string;
  packagePath: string;
  details?: NewGrade["quality"];
  baseline?: number;
}): GradedFile {
  const { row, previous, testFile, packagePath, details } = params;
  const messages = new Map(
    [
      ...(details?.families.grading?.reasons ?? []),
      ...(details?.families.generation?.reasons ?? []),
    ].map((reason) => [reason.code, reason.message])
  );
  return {
    fileId: row.fileId,
    testFile,
    packagePath,
    overall: row.overall,
    ...gradeForSnapshot(row),
    requiresReview: row.requiresReview,
    dimensions: roundRubricDimensions(row.dimensions),
    evidence: row.evidence,
    status: details ? "graded" : "unchanged",
    previousOverall: previous?.overall ?? null,
    previousRubricVersion: previous?.rubricVersion ?? null,
    delta:
      previous?.rubricVersion === RUBRIC_VERSION
        ? row.overall - previous.overall
        : null,
    baseline: params.baseline ?? null,
    reasons: row.reasons.map((reason) => ({
      ...reason,
      message:
        messages.get(reason.code) ??
        REASON_CATALOG[reason.code]?.title ??
        reason.code,
    })),
  };
}

async function persistBatch(
  projectRoot: string,
  grades: NewGrade[]
): Promise<void> {
  if (!grades.length) return;
  await serializeStoreWrite(projectRoot, async () => {
    await ensureStoreGitFiles(projectRoot);
    await upsertTestFiles(
      projectRoot,
      grades.map(({ file }) => file)
    );
    await appendSnapshots(
      projectRoot,
      grades.map(({ snapshot }) => snapshot)
    );
    for (const { file, snapshot, quality } of grades) {
      await writeGradeDetails(projectRoot, file.fileId, {
        snapshotId: snapshot.snapshotId,
        quality,
      });
    }
    await touchManifest(projectRoot, new Date().toISOString());
  });
}

export async function runGradeBatch(
  options: GradeOptions,
  directory = cwd()
): Promise<GradeBatchResult> {
  const { outputRoot, groups } = await selectCandidates(directory, options);
  const legacyWarning =
    "Legacy .taro/state.json found and was not migrated. Run taro migrate.";
  const packages = await Promise.all(
    [...groups].map(async ([root, candidates]) => {
      await checkGradeStorePaths(root);
      const paths = storePaths(root);
      const pendingMigration =
        !options.write &&
        existsSync(paths.legacyState) &&
        !existsSync(paths.manifest);
      if (pendingMigration && (options.ratchet || options.minScore !== null)) {
        const baselineHelp = options.ratchet
          ? " To create a missing .taro/grades/baseline.json, run taro grade --all --update-baseline."
          : "";
        throw new Error(legacyWarning + baselineHelp);
      }
      if (options.write) await migrateStateIfNeeded(root);
      const [profiles, overrides, storedFiles, latest, baseline] =
        await Promise.all([
          readPackageProfiles(root),
          readStoreJson(paths.overrides, taroOverridesSchema),
          readTestFiles(root),
          latestSnapshotByFile(root),
          readBaseline(root),
        ]);
      assertCompatibleBaseline(baseline, options);
      const ignore = createPathMatcher(overrides?.grade?.ignore ?? []);
      const byPath = new Map(storedFiles.map((file) => [file.testFile, file]));
      const parsed = await mapConcurrent(
        [...candidates].sort(),
        options.concurrency,
        async (file): Promise<ParsedTest | null> => {
          const testFile = normalizeGeneratedTestHistoryPath(root, file);
          if (ignore(testFile)) return null;
          const profile =
            profiles && findBestPackageProfile(profiles, testFile);
          const bytes = await readRtlTest(
            file,
            root,
            profile?.renderHelpers ?? []
          );
          return bytes ? { absolutePath: file, code: bytes } : null;
        }
      );
      return {
        root,
        pendingMigration,
        byPath,
        latest,
        profiles,
        sourceConfig: overrides?.sources,
        commit: options.write ? await shortGitCommit(root) : null,
        baseline: baseline?.rubricVersion === RUBRIC_VERSION ? baseline : null,
        tests: parsed.filter((test): test is ParsedTest => test !== null),
      };
    })
  );
  if (packages.some(({ pendingMigration }) => pendingMigration))
    process.stderr.write(`[taro] Warning: ${legacyWarning}\n`);
  let processed = 0;
  const total = packages.reduce((sum, { tests }) => sum + tests.length, 0);
  const files: GradedFile[] = [];
  for (const pkg of packages.sort((left, right) =>
    left.root.localeCompare(right.root)
  )) {
    const packageFiles: GradedFile[] = [];
    for (let start = 0; start < pkg.tests.length; start += BATCH_SIZE) {
      const chunk = await mapConcurrent(
        pkg.tests.slice(start, start + BATCH_SIZE),
        options.concurrency,
        async ({ absolutePath, code }) => {
          const relativePath = normalizeGeneratedTestHistoryPath(
            pkg.root,
            absolutePath
          );
          const stored = pkg.byPath.get(relativePath);
          const previous = stored && pkg.latest.get(stored.fileId);
          const hash = computeContentHash(code);
          const testFile = toRepoPath(outputRoot, absolutePath) ?? relativePath;
          const packagePath = toRepoPath(outputRoot, pkg.root) ?? ".";
          if (
            previous?.contentHash === hash &&
            previous.rubricVersion === RUBRIC_VERSION &&
            hasTraceableDimensions(previous.dimensions, previous.reasons)
          ) {
            return {
              result: outputFile({
                row: previous,
                previous,
                testFile,
                packagePath,
                baseline: pkg.baseline?.entries[previous.fileId]?.overall,
              }),
              grade: null,
            };
          }

          const profile =
            pkg.profiles && findBestPackageProfile(pkg.profiles, relativePath);
          const { gradeResult } = await scoreExistingTest({
            projectRoot: pkg.root,
            testFile: absolutePath,
            code: code.toString("utf8"),
            packagePath: stored?.packagePath ?? profile?.packagePath ?? ".",
            recordingFile:
              stored?.source.kind === "component" ? stored.source.path : null,
          });
          const quality = qualityFromScore(gradeResult);
          const record: TaroGeneratedTestRecord = {
            createdAt: new Date().toISOString(),
            packagePath: stored?.packagePath ?? profile?.packagePath ?? ".",
            recordingFile: stored?.source.path ?? null,
            testFile: relativePath,
            quality,
            requiresReview: gradeResult.requiresReview,
          };
          const file = makeTestFileRow(pkg.root, record, stored?.source);
          const snapshot = makeSnapshotRow(file, record, {
            taroVersion: TARO_VERSION,
            rubricVersion: RUBRIC_VERSION,
            contentHash: hash,
            evidence: gradeResult.evidence,
          });
          return {
            result: outputFile({
              row: snapshot,
              previous,
              testFile,
              packagePath,
              details: quality,
              baseline: pkg.baseline?.entries[file.fileId]?.overall,
            }),
            grade: { file, snapshot, quality },
          };
        }
      );
      if (options.write)
        await persistBatch(
          pkg.root,
          chunk.flatMap(({ grade }) => (grade ? [grade] : []))
        );
      packageFiles.push(...chunk.map(({ result }) => result));
      processed += chunk.length;
      process.stderr.write(`graded ${processed}/${total}\n`);
    }
    if (options.updateBaseline && packageFiles.length) {
      const entries = Object.fromEntries(
        packageFiles.map((file) => [
          file.fileId,
          {
            testFile:
              file.packagePath === "."
                ? file.testFile
                : file.testFile.slice(file.packagePath.length + 1),
            overall: file.overall,
          },
        ])
      );
      await serializeStoreWrite(pkg.root, () =>
        raiseBaseline(pkg.root, entries, RUBRIC_VERSION, {
          force: options.force,
        })
      );
    }
    if (options.write) {
      await serializeStoreWrite(pkg.root, async () => {
        const at = new Date().toISOString();
        await ensureStoreGitFiles(pkg.root);
        const gitRoot = await findGitRoot(pkg.root).catch(() => null);
        const [dates, project, churn] = await Promise.all([
          pkg.commit ? gitTestCreationDates(pkg.root) : undefined,
          readProjectIdentity(pkg.root, gitRoot),
          pkg.commit && options.selection.kind === "all"
            ? gitSourceChurn(pkg.root, Date.parse(at))
            : undefined,
        ]);
        const tests = await writeTestMetadata(pkg.root, pkg.tests, dates);
        const sizes =
          options.selection.kind === "all"
            ? await writeSourceRows({
                projectRoot: pkg.root,
                config: pkg.sourceConfig,
                coveragePath: options.coverage,
                tests,
                churn,
              })
            : {
                testLines: tests.reduce(
                  (sum, file) => sum + (file.lines ?? 0),
                  0
                ),
              };
        await appendGradeRun(
          pkg.root,
          options.selection.kind,
          pkg.commit,
          at,
          sizes
        );
        await touchManifest(pkg.root, at, project);
      });
    }
    files.push(...packageFiles);
  }
  const failures = files.flatMap((file) => {
    const failure = evaluateGradeGate(file, options);
    return failure ? [failure] : [];
  });
  const compared = options.ratchet
    ? files.filter((file) => file.baseline !== null).length
    : 0;
  return {
    rubricVersion: RUBRIC_VERSION,
    taroVersion: TARO_VERSION,
    summary: {
      graded: files.filter((file) => file.status === "graded").length,
      unchanged: files.filter((file) => file.status === "unchanged").length,
      improved: files.filter((file) => (file.delta ?? 0) > 0).length,
      regressed: files.filter((file) => (file.delta ?? 0) < 0).length,
      compared,
      new: options.ratchet ? files.length - compared : 0,
      gate: failures.length ? "failed" : "passed",
    },
    files,
    failures,
  };
}

export async function executePublicGrade(
  options: GradeOptions
): Promise<number> {
  const result = await runGradeBatch(options);
  const output = formatGradeResult(result, options.format);
  if (options.output) await writeFile(options.output, output, "utf8");
  else process.stdout.write(output);
  return result.summary.gate === "failed" ? 1 : 0;
}

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { RUBRIC_VERSION } from "#core/rubric.ts";
import { toRepoPath } from "#core/state-paths.ts";
import { readGradeDetails, writeGradeDetails } from "#core/store/details.ts";
import { ensureStoreGitFiles } from "#core/store/gitfiles.ts";
import {
  appendSnapshots,
  latestSnapshotByFile,
  readSnapshots,
  readTestFiles,
  trimHistory,
  upsertTestFile,
} from "#core/store/grades.ts";
import { readStoreText } from "#core/store/io.ts";
import { rewriteJsonl } from "#core/store/jsonl.ts";
import {
  createManifest,
  readManifest,
  touchManifest,
  writeManifest,
} from "#core/store/manifest.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  readPackageProfiles,
  writePackageProfiles,
} from "#core/store/profile.ts";
import {
  readCachedMockStore,
  readScanCache,
  writeCachedMockStore,
  writeScanCache,
} from "#core/store/scan-cache.ts";
import {
  legacyGradeToGenerated,
  makeHistoryRecord,
  makeSnapshotRow,
  makeTestFileRow,
  readTestContentHash,
} from "#core/store/snapshot.ts";
import { classifyTestSource } from "#core/test-discovery.ts";
import type {
  TaroGeneratedTestRecord,
  TaroPackageProfile,
  TaroState,
} from "#types/state.ts";
import type {
  GradeSnapshotRow,
  PackageProfile,
  TestFileSource,
} from "#types/store.ts";
import { TARO_VERSION } from "#version.ts";

type StateQuality = TaroGeneratedTestRecord["quality"];

function emptyScan(
  profile: PackageProfile
): Omit<TaroPackageProfile, keyof PackageProfile> {
  return {
    conventions: {
      scannedAt: profile.scannedAt,
      projectRoot: ".",
      importStyle: profile.importStyle.value,
      mockPattern: profile.mockPattern.value,
      folderPattern: profile.folderPattern.value,
      fileExtension: profile.fileExtension.value,
      testFiles: [],
    },
    renderTargets: [],
    repeatedMockTargets: [],
    sharedMockFactories: [],
    boundaryProfiles: [],
    boundaryExemplars: [],
    interactionContracts: [],
    inlineSafeMockTargets: [],
    mutationLifecycles: [],
    instabilityWarnings: [],
    mockRecommendations: [],
    exemplars: [],
  };
}

const writeQueues = new Map<string, Promise<void>>();

export async function serializeStoreWrite<T>(
  projectRoot: string,
  write: () => Promise<T>
): Promise<T> {
  const pending = writeQueues.get(projectRoot) ?? Promise.resolve();
  const result = pending.then(write);
  const next = result.then(
    () => undefined,
    () => undefined
  );
  writeQueues.set(projectRoot, next);
  try {
    return await result;
  } finally {
    if (writeQueues.get(projectRoot) === next) writeQueues.delete(projectRoot);
  }
}

export async function readHistoryDetails(
  projectRoot: string,
  snapshot: GradeSnapshotRow
): Promise<StateQuality | undefined> {
  const cached = await readGradeDetails(projectRoot, snapshot.fileId).catch(
    () => null
  );
  return cached?.snapshotId === snapshot.snapshotId
    ? cached.quality
    : undefined;
}

export async function readCompatibleState(
  projectRoot: string
): Promise<{ state: TaroState; scanIncomplete: boolean } | null> {
  const manifest = await readManifest(projectRoot);
  if (
    !manifest &&
    (await readStoreText(storePaths(projectRoot).legacyState)) !== null
  )
    return null;

  const [profiles, files, snapshots, mockStore] = await Promise.all([
    readPackageProfiles(projectRoot),
    readTestFiles(projectRoot),
    readSnapshots(projectRoot),
    readCachedMockStore(projectRoot),
  ]);
  if (!manifest && !profiles && !files.length) return null;

  const packages = await Promise.all(
    Object.entries(profiles?.packages ?? {}).map(async ([key, profile]) => {
      const scan = await readScanCache(projectRoot, key);
      const { rtlTestFileCount: _count, ...slim } = profile;
      return {
        key,
        profile: { ...slim, ...(scan ?? emptyScan(profile)) },
        cacheMissing: scan === null,
      };
    })
  );

  const filesById = new Map(files.map((file) => [file.fileId, file]));
  const snapshotsKept = trimHistory(snapshots);
  const detailsById = new Map<string, StateQuality | undefined>();
  await Promise.all(
    trimHistory(snapshotsKept, 1).map(async (snapshot) => {
      detailsById.set(
        snapshot.snapshotId,
        await readHistoryDetails(projectRoot, snapshot)
      );
    })
  );
  const history = snapshotsKept.flatMap((snapshot) => {
    const file = filesById.get(snapshot.fileId);
    return file
      ? [
          makeHistoryRecord(
            file,
            snapshot,
            detailsById.get(snapshot.snapshotId)
          ),
        ]
      : [];
  });
  const createdAt =
    manifest?.createdAt ??
    snapshotsKept[0]?.createdAt ??
    new Date().toISOString();
  return {
    scanIncomplete:
      profiles === null || packages.some(({ cacheMissing }) => cacheMissing),
    state: {
      version: 2,
      meta: {
        createdAt,
        updatedAt:
          manifest?.updatedAt ?? snapshotsKept.at(-1)?.createdAt ?? createdAt,
        taroVersion: manifest?.taroVersion ?? TARO_VERSION,
      },
      packages: Object.fromEntries(
        packages.map(({ key, profile }) => [key, profile])
      ),
      mockStore: mockStore ?? {
        rootDir: null,
        importHint: null,
        resources: [],
      },
      generatedTests: history,
      gradedTests: [],
    },
  };
}

export async function readLatestHistoryForLearning(
  projectRoot: string
): Promise<TaroGeneratedTestRecord[] | null> {
  const [files, latest] = await Promise.all([
    readTestFiles(projectRoot),
    latestSnapshotByFile(projectRoot),
  ]);
  if (!files.length) return null;
  return files.flatMap((file) => {
    const snapshot = latest.get(file.fileId);
    return snapshot ? [makeHistoryRecord(file, snapshot)] : [];
  });
}

async function toPackageProfile(
  projectRoot: string,
  profile: TaroPackageProfile
): Promise<PackageProfile> {
  const testFiles = await Promise.all(
    profile.conventions.testFiles.map(async (test) => {
      const path = toRepoPath(projectRoot, test.path);
      if (!path) return false;
      const code = await readFile(join(projectRoot, path), "utf8").catch(
        () => ""
      );
      return (
        classifyTestSource(
          code,
          join(projectRoot, path),
          projectRoot,
          profile.renderHelpers
        ) === "rtl"
      );
    })
  );
  const trim = <T>(signal: {
    value: T;
    confidence: "low" | "medium" | "high";
    evidence: string[];
  }) => ({ ...signal, evidence: signal.evidence.slice(0, 5) });
  return {
    packagePath: profile.packagePath,
    packageName: profile.packageName,
    scannedAt: profile.scannedAt,
    testFileCount: profile.testFileCount,
    rtlTestFileCount: testFiles.filter(Boolean).length,
    importStyle: trim(profile.importStyle),
    runner: trim(profile.runner),
    jestDomSetup: trim(profile.jestDomSetup),
    mockPattern: trim(profile.mockPattern),
    folderPattern: trim(profile.folderPattern),
    fileExtension: trim(profile.fileExtension),
    renderHelpers: profile.renderHelpers,
    providerWrappers: profile.providerWrappers,
    fixtureRoots: profile.fixtureRoots,
    teaching: profile.teaching,
    playwrightAuth: profile.playwrightAuth,
    warnings: profile.warnings,
  };
}

async function writeScanState(
  projectRoot: string,
  state: TaroState,
  storeRoot: string
): Promise<void> {
  const profiles = Object.entries(state.packages);
  const slim = await Promise.all(
    profiles.map(
      async ([key, profile]) =>
        [key, await toPackageProfile(projectRoot, profile)] as const
    )
  );
  await Promise.all([
    writePackageProfiles(storeRoot, Object.fromEntries(slim)),
    ...profiles.map(([key, profile]) =>
      writeScanCache(
        storeRoot,
        profile,
        key === "." ? state.mockStore : undefined
      )
    ),
  ]);
  if (!state.packages["."])
    await writeCachedMockStore(storeRoot, state.mockStore);
}

export async function writeCompatibleState(
  projectRoot: string,
  state: TaroState,
  options: { storeRoot?: string; rubricVersion?: number } = {}
): Promise<void> {
  const storeRoot = options.storeRoot ?? projectRoot;
  return serializeStoreWrite(storeRoot, async () => {
    const paths = storePaths(storeRoot);
    const [previousFiles, previousSnapshots] = await Promise.all([
      readTestFiles(storeRoot),
      readSnapshots(storeRoot),
    ]);
    const files = new Map(previousFiles.map((file) => [file.fileId, file]));
    const previousByTime = new Map(
      previousSnapshots.map((snapshot) => [
        `${snapshot.fileId}\n${snapshot.createdAt}`,
        snapshot,
      ])
    );
    const history = [
      ...state.generatedTests,
      ...state.gradedTests.map(legacyGradeToGenerated),
    ].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const currentFiles = new Map<string, ReturnType<typeof makeTestFileRow>>();
    const details = new Map<
      string,
      { snapshotId: string; quality: StateQuality }
    >();
    const rows = history.map((record) => {
      const file = makeTestFileRow(projectRoot, record);
      const previousFile =
        files.get(file.fileId) ?? currentFiles.get(file.fileId);
      if (previousFile) {
        file.firstGradedAt = previousFile.firstGradedAt;
        if (previousFile.source.path === file.source.path)
          file.source = previousFile.source;
      }
      currentFiles.set(file.fileId, file);
      const previous = previousByTime.get(
        `${file.fileId}\n${record.createdAt}`
      );
      const snapshot =
        previous?.overall === record.quality.overall &&
        previous.requiresReview === record.requiresReview
          ? previous
          : makeSnapshotRow(file, record, {
              taroVersion: state.meta.taroVersion,
              rubricVersion: options.rubricVersion ?? RUBRIC_VERSION,
              contentHash: null,
              migrated: options.rubricVersion !== undefined,
            });
      if (
        record.quality.families.generation ||
        record.quality.families.grading
      ) {
        details.set(file.fileId, {
          snapshotId: snapshot.snapshotId,
          quality: record.quality,
        });
      }
      return snapshot;
    });
    const sortedFiles = [...currentFiles.values()].sort((left, right) =>
      left.fileId.localeCompare(right.fileId)
    );
    const sortedSnapshots = trimHistory(rows);
    await ensureStoreGitFiles(storeRoot);
    if (
      JSON.stringify(previousFiles) !== JSON.stringify(sortedFiles) ||
      (await readStoreText(paths.testFiles)) === null
    ) {
      await rewriteJsonl(paths.testFiles, sortedFiles);
    }
    if (
      JSON.stringify(previousSnapshots) !== JSON.stringify(sortedSnapshots) ||
      (await readStoreText(paths.snapshots)) === null
    ) {
      await rewriteJsonl(paths.snapshots, sortedSnapshots);
    }
    await writeScanState(projectRoot, state, storeRoot);
    await Promise.all(
      [...details].map(([fileId, detail]) =>
        writeGradeDetails(storeRoot, fileId, detail)
      )
    );
    await writeManifest(
      storeRoot,
      createManifest(state.meta.createdAt, state.meta.updatedAt)
    );
  });
}

export async function persistGradeRecord(
  projectRoot: string,
  record: TaroGeneratedTestRecord,
  source?: TestFileSource,
  evidence?: GradeSnapshotRow["evidence"]
): Promise<void> {
  const file = makeTestFileRow(projectRoot, record, source);
  const snapshot = makeSnapshotRow(file, record, {
    taroVersion: TARO_VERSION,
    rubricVersion: RUBRIC_VERSION,
    evidence,
    contentHash: await readTestContentHash(projectRoot, file.testFile),
  });
  await serializeStoreWrite(projectRoot, async () => {
    await ensureStoreGitFiles(projectRoot);
    await upsertTestFile(projectRoot, file);
    await appendSnapshots(projectRoot, [snapshot]);
    await writeGradeDetails(projectRoot, file.fileId, {
      snapshotId: snapshot.snapshotId,
      quality: record.quality,
    });
    await touchManifest(projectRoot, record.createdAt);
  });
}

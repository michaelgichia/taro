import { existsSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { resolveOwnedPath } from "#core/package-root.ts";
import {
  repairStoredPath,
  safeParseTaroState,
} from "#core/state.validation.ts";
import { resolveStoreGitFiles } from "#core/store/gitfiles.ts";
import {
  appendSnapshots,
  readSnapshots,
  readTestFiles,
  upsertTestFiles,
} from "#core/store/grades.ts";
import { readStoreText, writeStoreJson } from "#core/store/io.ts";
import { readManifest } from "#core/store/manifest.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  serializeStoreWrite,
  writeCompatibleState,
} from "#core/store/state-compatibility.ts";
import type { TaroState } from "#types/state.ts";

export class TaroMigrationError extends Error {}

export type MigrationResult = {
  files: number;
  snapshots: number;
  pathsRepaired: number;
  pathsNulled: number;
  warnings: string[];
};

async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function repairBackupPaths(projectRoot: string, state: TaroState): TaroState {
  function visit(value: unknown): unknown {
    if (typeof value === "string") {
      if (/^(?:[\\/]|[a-z]:[\\/])/iu.test(value)) {
        return value === projectRoot
          ? "."
          : (repairStoredPath(projectRoot, value) ?? "[outside the package]");
      }
      return value.replaceAll(projectRoot, ".").replaceAll(homedir(), "[home]");
    }
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          visit(key) as string,
          visit(entry),
        ])
      );
    }
    return value;
  }
  return visit(state) as TaroState;
}

function describeMigration(
  projectRoot: string,
  legacy: TaroState,
  repaired: TaroState,
  warnings: string[]
): MigrationResult {
  let pathsRepaired = 0;
  let pathsNulled = 0;
  for (const record of [...legacy.generatedTests, ...legacy.gradedTests]) {
    for (const original of [record.recordingFile, record.testFile]) {
      if (original === null) continue;
      const path = repairStoredPath(projectRoot, original);
      if (path === null) pathsNulled++;
      else if (path !== original) pathsRepaired++;
    }
  }
  const records = [...repaired.generatedTests, ...repaired.gradedTests];
  return {
    files: new Set(
      records.map((record) => `${record.packagePath}\n${record.testFile}`)
    ).size,
    snapshots: records.length,
    pathsRepaired,
    pathsNulled,
    warnings,
  };
}

export function formatMigrationResult(summary: MigrationResult): string {
  return `${summary.files} files, ${summary.snapshots} snapshots, ${summary.pathsRepaired} paths repaired, ${summary.pathsNulled} paths nulled`;
}

export async function migrateLegacyState(
  projectRoot: string,
  options: { dryRun?: boolean } = {}
): Promise<MigrationResult | null> {
  const paths = storePaths(projectRoot);
  if (!existsSync(paths.legacyState)) return null;
  return serializeStoreWrite(projectRoot, async () => {
    if (await readManifest(projectRoot)) return null;
    const original = await readStoreText(paths.legacyState);
    if (original === null) return null;

    const backup = paths.backupFile(new Date().toISOString());
    let stageRoot: string | undefined;
    let backedUp = false;
    let rollbackFailed = false;
    const moves: { to: string; saved: string | null; promoted: boolean }[] = [];
    try {
      const payload: unknown = JSON.parse(original);
      const legacy = safeParseTaroState(payload);
      const repaired = safeParseTaroState(payload, projectRoot);
      if (!legacy.success || !repaired.success)
        throw new Error("Invalid legacy state shape");
      const summary = describeMigration(
        projectRoot,
        legacy.data,
        repaired.data,
        repaired.warnings
      );
      if (options.dryRun) return summary;

      await resolveOwnedPath(projectRoot, paths.backup);
      const gitFiles = await resolveStoreGitFiles(projectRoot);
      const backupState = repairBackupPaths(projectRoot, repaired.data);
      await writeStoreJson(backup, backupState);
      backedUp = true;
      stageRoot = await mkdtemp(join(paths.root, ".migration-"));
      const staging = storePaths(stageRoot);
      await mkdir(staging.root, { recursive: true });
      for (const key of ["gitignore", "gitattributes"] as const) {
        if (await entryExists(gitFiles[key]))
          await copyFile(gitFiles[key], staging[key]);
      }
      const existingFiles = await readTestFiles(projectRoot);
      const existingSnapshots = await readSnapshots(projectRoot);
      await writeCompatibleState(projectRoot, backupState, {
        storeRoot: stageRoot,
        rubricVersion: 1,
      });
      if (existingFiles.length) await upsertTestFiles(stageRoot, existingFiles);
      if (existingSnapshots.length)
        await appendSnapshots(stageRoot, existingSnapshots);

      for (const key of [
        "testFiles",
        "snapshots",
        "profile",
        "scanDirectory",
        "gradeDetailsDirectory",
        "gitignore",
        "gitattributes",
        "manifest",
      ] as const) {
        const from = staging[key];
        const to = paths[key];
        if (!(await entryExists(from))) continue;
        await mkdir(dirname(to), { recursive: true });
        const move = { to, saved: null as string | null, promoted: false };
        moves.push(move);
        if (await entryExists(to)) {
          const saved = join(stageRoot, `saved-${key}`);
          await rename(to, saved);
          move.saved = saved;
        }
        await rename(from, to);
        move.promoted = true;
      }
      await unlink(paths.legacyState);
      return summary;
    } catch (error) {
      for (const move of moves.reverse()) {
        try {
          if (move.promoted)
            await rm(move.to, { recursive: true, force: true });
          if (move.saved) await rename(move.saved, move.to);
        } catch {
          rollbackFailed = true;
        }
      }
      throw new TaroMigrationError(
        `Taro migration failed: ${error instanceof Error ? error.message : String(error)}. Backup: ${backedUp ? backup : "unavailable"}.` +
          (rollbackFailed ? ` Rollback files retained at ${stageRoot}.` : "")
      );
    } finally {
      if (stageRoot && !rollbackFailed)
        await rm(stageRoot, { recursive: true, force: true });
    }
  });
}

export async function migrateStateIfNeeded(projectRoot: string): Promise<void> {
  const result = await migrateLegacyState(projectRoot);
  if (result) {
    process.stderr.write(
      `[taro] Migrated state: ${formatMigrationResult(result)}\n`
    );
    for (const warning of result.warnings) {
      process.stderr.write(`[taro] ${warning}\n`);
    }
  }
}

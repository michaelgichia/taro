import { RUBRIC_VERSION } from "#core/rubric.ts";
import { readStoreJson, writeStoreJson } from "#core/store/io.ts";
import { STORE_FILES, storePaths } from "#core/store/paths.ts";
import {
  manifestSchema,
  STORE_FILE_VERSIONS,
  STORE_SCHEMA_VERSION,
} from "#core/store/schemas.ts";
import type { TaroManifest } from "#types/store.ts";
import { TARO_VERSION } from "#version.ts";

export function createManifest(
  createdAt: string,
  updatedAt = createdAt,
  project?: TaroManifest["project"]
): TaroManifest {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    taroVersion: TARO_VERSION,
    rubricVersion: RUBRIC_VERSION,
    createdAt,
    updatedAt,
    project,
    files: {
      [STORE_FILES.testFiles]: { schemaVersion: STORE_FILE_VERSIONS.testFiles },
      [STORE_FILES.snapshots]: { schemaVersion: STORE_FILE_VERSIONS.snapshots },
      [STORE_FILES.runs]: { schemaVersion: STORE_FILE_VERSIONS.runs },
      [STORE_FILES.rules]: { schemaVersion: STORE_FILE_VERSIONS.rules },
      [STORE_FILES.sources]: { schemaVersion: STORE_FILE_VERSIONS.sources },
      [STORE_FILES.baseline]: { schemaVersion: STORE_FILE_VERSIONS.baseline },
      [STORE_FILES.profile]: { schemaVersion: STORE_FILE_VERSIONS.profile },
    },
  };
}

export function readManifest(
  projectRoot: string
): Promise<TaroManifest | null> {
  return readStoreJson(storePaths(projectRoot).manifest, manifestSchema);
}

export async function writeManifest(
  projectRoot: string,
  value: TaroManifest
): Promise<void> {
  await writeStoreJson(
    storePaths(projectRoot).manifest,
    manifestSchema.parse(value)
  );
}

export async function touchManifest(
  projectRoot: string,
  updatedAt: string,
  project?: TaroManifest["project"]
): Promise<void> {
  const previous = await readManifest(projectRoot);
  await writeManifest(
    projectRoot,
    createManifest(
      previous?.createdAt ?? updatedAt,
      updatedAt,
      project ?? previous?.project
    )
  );
}

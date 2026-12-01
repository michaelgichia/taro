import type { z } from "zod";

import { readStoreJson, writeStoreJson } from "#core/store/io.ts";
import { storePaths } from "#core/store/paths.ts";
import { scanCacheSchemas, STORE_FILE_VERSIONS } from "#core/store/schemas.ts";
import type { TaroPackageProfile, TaroState } from "#types/state.ts";

type ScanCache = Pick<
  TaroPackageProfile,
  | "conventions"
  | "exemplars"
  | "renderTargets"
  | "boundaryProfiles"
  | "boundaryExemplars"
  | "interactionContracts"
  | "mutationLifecycles"
  | "repeatedMockTargets"
  | "sharedMockFactories"
  | "inlineSafeMockTargets"
  | "mockRecommendations"
  | "instabilityWarnings"
>;

export async function writeScanCache(
  projectRoot: string,
  profile: TaroPackageProfile,
  mockStore?: TaroState["mockStore"]
): Promise<void> {
  const { packagePath } = profile;
  const { scanFile } = storePaths(projectRoot);
  // Each schema selects its own top-level fields from the profile.
  const payload = {
    ...profile,
    schemaVersion: STORE_FILE_VERSIONS.scanCache,
    mockStore,
  };
  await Promise.all(
    (Object.keys(scanCacheSchemas) as Array<keyof typeof scanCacheSchemas>).map(
      (name) =>
        writeStoreJson(
          scanFile(packagePath, name),
          scanCacheSchemas[name].parse(payload)
        )
    )
  );
}

export async function readScanCache(
  projectRoot: string,
  packagePath: string
): Promise<ScanCache | null> {
  const { scanFile } = storePaths(projectRoot);
  const schemas = Object.entries(scanCacheSchemas) as Array<
    [keyof typeof scanCacheSchemas, z.ZodType<Partial<ScanCache>>]
  >;
  const files = await Promise.all(
    schemas.map(([name, schema]) =>
      readStoreJson(scanFile(packagePath, name), schema)
    )
  ).catch(() => null);
  if (!files || files.some((file) => file === null)) return null;
  const {
    schemaVersion: _version,
    mockStore: _mockStore,
    ...cache
  } = Object.assign({}, ...files);
  return cache;
}

export async function readCachedMockStore(
  projectRoot: string
): Promise<TaroState["mockStore"] | null> {
  const value = await readStoreJson(
    storePaths(projectRoot).scanFile(".", "mockTargets"),
    scanCacheSchemas.mockTargets
  ).catch(() => null);
  return value?.mockStore ?? null;
}

export async function writeCachedMockStore(
  projectRoot: string,
  mockStore: TaroState["mockStore"]
): Promise<void> {
  const path = storePaths(projectRoot).scanFile(".", "mockTargets");
  const current = await readStoreJson(path, scanCacheSchemas.mockTargets).catch(
    () => null
  );
  await writeStoreJson(
    path,
    scanCacheSchemas.mockTargets.parse({
      schemaVersion: STORE_FILE_VERSIONS.scanCache,
      repeatedMockTargets: [],
      sharedMockFactories: [],
      inlineSafeMockTargets: [],
      ...current,
      mockStore,
    })
  );
}

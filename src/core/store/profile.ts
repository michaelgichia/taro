import { readStoreJson, writeStoreJson } from "#core/store/io.ts";
import { storePaths } from "#core/store/paths.ts";
import {
  packageProfileFileSchema,
  STORE_FILE_VERSIONS,
} from "#core/store/schemas.ts";
import type { PackageProfile, PackageProfileFile } from "#types/store.ts";

export function readPackageProfiles(
  projectRoot: string
): Promise<PackageProfileFile | null> {
  return readStoreJson(
    storePaths(projectRoot).profile,
    packageProfileFileSchema
  );
}

export async function writePackageProfiles(
  projectRoot: string,
  packages: Record<string, PackageProfile>
): Promise<void> {
  const value = packageProfileFileSchema.parse({
    schemaVersion: STORE_FILE_VERSIONS.profile,
    packages: Object.fromEntries(
      Object.entries(packages).sort(([left], [right]) =>
        left.localeCompare(right)
      )
    ),
  });
  await writeStoreJson(storePaths(projectRoot).profile, value);
}

import { readStoreJson, writeStoreJson } from "#core/store/io.ts";
import { storePaths } from "#core/store/paths.ts";
import { baselineSchema, STORE_FILE_VERSIONS } from "#core/store/schemas.ts";
import type { BaselineEntry, BaselineFile } from "#types/store.ts";

export function readBaseline(
  projectRoot: string
): Promise<BaselineFile | null> {
  return readStoreJson(storePaths(projectRoot).baseline, baselineSchema);
}

export async function writeBaseline(
  projectRoot: string,
  baseline: BaselineFile
): Promise<void> {
  const validated = baselineSchema.parse({
    ...baseline,
    entries: Object.fromEntries(
      Object.entries(baseline.entries).sort(([left], [right]) =>
        left.localeCompare(right)
      )
    ),
  });
  await writeStoreJson(storePaths(projectRoot).baseline, validated);
}

export async function raiseBaseline(
  projectRoot: string,
  entries: Record<string, BaselineEntry>,
  rubricVersion: number,
  options: { force?: boolean; updatedAt?: string } = {}
): Promise<void> {
  const previous = await readBaseline(projectRoot);
  if (previous && previous.rubricVersion !== rubricVersion && !options.force) {
    throw new Error(
      `Baseline was written with rubric v${previous.rubricVersion}. Re-create it: taro grade --all --update-baseline --force`
    );
  }
  const next =
    previous?.rubricVersion === rubricVersion ? { ...previous.entries } : {};
  for (const [fileId, entry] of Object.entries(entries)) {
    if (
      options.force ||
      !next[fileId] ||
      entry.overall >= next[fileId].overall
    ) {
      next[fileId] = entry;
    }
  }
  await writeBaseline(projectRoot, {
    schemaVersion: STORE_FILE_VERSIONS.baseline,
    rubricVersion,
    updatedAt: options.updatedAt ?? new Date().toISOString(),
    entries: next,
  });
}

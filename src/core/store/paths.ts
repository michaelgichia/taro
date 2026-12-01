import { dirname, join } from "node:path";

import { resolveOwnedPath } from "#core/package-root.ts";
import { getProjectStatePath } from "#project-state.ts";

export const STORE_FILES = {
  testFiles: "grades/files.jsonl",
  snapshots: "grades/snapshots.jsonl",
  runs: "grades/runs.jsonl",
  rules: "grades/rules.jsonl",
  sources: "grades/sources.jsonl",
  baseline: "grades/baseline.json",
  profile: "profile/packages.json",
} as const;

export const SCAN_CACHE_FILES = {
  conventions: "conventions.json",
  renderTargets: "render-targets.json",
  boundaryProfiles: "boundary-profiles.json",
  boundaryExemplars: "boundary-exemplars.json",
  interactionContracts: "interaction-contracts.json",
  mutationLifecycles: "mutation-lifecycles.json",
  mockTargets: "mock-targets.json",
  mockRecommendations: "mock-recommendations.json",
  instabilityWarnings: "instability-warnings.json",
} as const;

export function storePaths(projectRoot: string) {
  const root = getProjectStatePath(projectRoot);
  const cache = join(root, "cache");
  const backup = join(root, "backup");

  return {
    root,
    cache,
    backup,
    legacyState: join(root, "state.json"),
    manifest: join(root, "manifest.json"),
    scanDirectory: join(cache, "scan"),
    gradeDetailsDirectory: join(cache, "grade-details"),
    overrides: join(root, "overrides.json"),
    testFiles: join(root, STORE_FILES.testFiles),
    snapshots: join(root, STORE_FILES.snapshots),
    runs: join(root, STORE_FILES.runs),
    rules: join(root, STORE_FILES.rules),
    sources: join(root, STORE_FILES.sources),
    baseline: join(root, STORE_FILES.baseline),
    profile: join(root, STORE_FILES.profile),
    gitignore: join(root, ".gitignore"),
    gitattributes: join(root, ".gitattributes"),
    lock: join(root, ".store-write.lock"),
    scanFile(packagePath: string, name: keyof typeof SCAN_CACHE_FILES) {
      const packageKey =
        packagePath === "." ? "_root" : packagePath.replaceAll("/", "__");
      return join(cache, "scan", packageKey, SCAN_CACHE_FILES[name]);
    },
    gradeDetails: (fileId: string) =>
      join(cache, "grade-details", `${fileId}.json`),
    backupFile: (timestamp: string) =>
      join(backup, `state.v2.${timestamp.replaceAll(":", "-")}.json`),
  };
}

export async function checkGradeStorePaths(projectRoot: string): Promise<void> {
  const paths = storePaths(projectRoot);
  await Promise.all(
    [
      paths.root,
      dirname(paths.testFiles),
      dirname(paths.profile),
      paths.testFiles,
      paths.snapshots,
      paths.runs,
      paths.rules,
      paths.sources,
      paths.profile,
      paths.baseline,
      paths.overrides,
      paths.legacyState,
      paths.cache,
      paths.gradeDetailsDirectory,
      paths.manifest,
    ].map((path) => resolveOwnedPath(projectRoot, path))
  );
}

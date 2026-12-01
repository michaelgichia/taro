import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";

import { toRepoPath } from "#core/state-paths.ts";

type PackageManifest = { workspaces?: unknown };

export type TaroPackageScope = {
  root: string;
  workspacePatterns: string[] | null;
};

async function isFile(filePath: string): Promise<boolean> {
  return stat(filePath)
    .then((entry) => entry.isFile())
    .catch(() => false);
}

async function readPackageManifest(packageJsonPath: string) {
  const source = await readFile(packageJsonPath, "utf-8");
  return JSON.parse(source) as PackageManifest;
}

export async function resolveTaroPackageScope(
  startPath: string,
  fallbackRoot = startPath
): Promise<TaroPackageScope> {
  const resolvedStart = await realpath(resolve(startPath)).catch(() =>
    resolve(startPath)
  );
  const resolvedFallbackRoot = await realpath(resolve(fallbackRoot)).catch(() =>
    resolve(fallbackRoot)
  );
  const startStat = await stat(resolvedStart).catch(() => null);
  let currentDir = startStat?.isFile() ? dirname(resolvedStart) : resolvedStart;

  while (true) {
    const packageJsonPath = join(currentDir, "package.json");

    if (await isFile(packageJsonPath)) {
      const manifest = await readPackageManifest(packageJsonPath);
      if (manifest.workspaces === undefined) {
        return { root: currentDir, workspacePatterns: null };
      }
      const declaration = manifest.workspaces;
      const patterns =
        declaration &&
        typeof declaration === "object" &&
        "packages" in declaration
          ? declaration.packages
          : declaration;
      return {
        root: currentDir,
        workspacePatterns: Array.isArray(patterns)
          ? patterns.filter(
              (pattern): pattern is string => typeof pattern === "string"
            )
          : [],
      };
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir || currentDir === parse(currentDir).root) {
      const fallbackStat = await stat(resolvedFallbackRoot).catch(() => null);
      return {
        root: fallbackStat?.isFile()
          ? dirname(resolvedFallbackRoot)
          : resolvedFallbackRoot,
        workspacePatterns: null,
      };
    }

    currentDir = parentDir;
  }
}

/**
 * Workspace aggregators do not own Taro state. Package commands call this
 * after grouping inputs into their owning workspace members.
 */
export async function resolveTaroPackageRoot(
  startPath: string,
  fallbackRoot = startPath
): Promise<string> {
  const scope = await resolveTaroPackageScope(startPath, fallbackRoot);
  if (scope.workspacePatterns !== null) {
    throw new Error(
      `Taro configuration is package-owned. ${scope.root} is a workspace root; run Taro from the package that owns the target so state is written to <package-root>/.taro.`
    );
  }
  return scope.root;
}

export async function resolveOwnedPath(
  projectRoot: string,
  candidate: string
): Promise<string | null> {
  const actual = await realpath(candidate).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  });
  if (actual !== null && !toRepoPath(projectRoot, actual)) {
    throw new Error(`Path is outside the package root: ${candidate}`);
  }
  return actual;
}

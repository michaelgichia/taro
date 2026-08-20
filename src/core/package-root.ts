import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";

type PackageManifest = { workspaces?: unknown };

async function isFile(filePath: string): Promise<boolean> {
  return stat(filePath)
    .then((entry) => entry.isFile())
    .catch(() => false);
}

async function readPackageManifest(packageJsonPath: string) {
  const source = await readFile(packageJsonPath, "utf-8");
  return JSON.parse(source) as PackageManifest;
}

/**
 * Resolve the package that owns a target and keep Taro state package-local.
 * Workspace aggregators are not valid Taro roots because their state would
 * silently combine conventions from otherwise independent packages.
 */
export async function resolveTaroPackageRoot(
  startPath: string,
  fallbackRoot = startPath
): Promise<string> {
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
      if (manifest.workspaces !== undefined) {
        throw new Error(
          `Taro configuration is package-owned. ${currentDir} is a workspace root; run Taro from the package that owns the target so state is written to <package-root>/.taro.`
        );
      }

      return currentDir;
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir || currentDir === parse(currentDir).root) {
      const fallbackStat = await stat(resolvedFallbackRoot).catch(() => null);
      return fallbackStat?.isFile()
        ? dirname(resolvedFallbackRoot)
        : resolvedFallbackRoot;
    }

    currentDir = parentDir;
  }
}

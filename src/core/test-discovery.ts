import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

import { parse } from "@babel/parser";
import traverseModule from "@babel/traverse";

import { toRepoPath } from "#core/state-paths.ts";
import type { TaroRenderHelperProfile } from "#types/state.ts";

const traverse =
  (traverseModule as { default?: typeof traverseModule }).default ??
  traverseModule;
const skippedDirectories = new Set([
  "node_modules",
  ".git",
  ".taro",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
]);

export function isTestFilePath(
  path: string,
  includeModuleExtensions = true
): boolean {
  return includeModuleExtensions
    ? /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path)
    : /\.(?:test|spec)\.[jt]sx?$/u.test(path);
}

export async function findTestFiles(
  startDirectory: string,
  options: {
    packageRoot?: string;
    ignore?: (relativePath: string) => boolean;
  } = {}
): Promise<string[]> {
  const files: string[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      (error) => {
        if (options.packageRoot) throw error;
        return [];
      }
    );
    if (
      options.packageRoot &&
      directory !== options.packageRoot &&
      entries.some((entry) => entry.name === "package.json" && entry.isFile())
    )
      return;

    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !skippedDirectories.has(entry.name)) {
        await walk(path);
      } else if (entry.isFile() && isTestFilePath(entry.name, false)) {
        const relativePath = toRepoPath(
          options.packageRoot ?? startDirectory,
          path
        );
        if (relativePath && !options.ignore?.(relativePath)) files.push(path);
      }
    }
  }
  await walk(startDirectory);
  return files.sort();
}

export async function findWorkspacePackages(
  workspaceRoot: string,
  matches: (path: string) => boolean
): Promise<string[]> {
  const packages: string[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    if (
      directory !== workspaceRoot &&
      entries.some(
        (entry) => entry.name === "package.json" && entry.isFile()
      ) &&
      matches(relative(workspaceRoot, directory).replaceAll("\\", "/"))
    ) {
      packages.push(directory);
    }
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        !skippedDirectories.has(entry.name) &&
        !entry.name.startsWith(".")
      ) {
        await walk(join(directory, entry.name));
      }
    }
  }
  await walk(workspaceRoot);
  return packages.sort();
}

function normalizeImport(specifier: string, importer: string): string {
  return specifier.startsWith(".")
    ? resolve(dirname(importer), specifier)
        .replace(/\.[cm]?[jt]sx?$/u, "")
        .replace(/[/\\]index$/u, "")
    : specifier;
}

export function classifyTestSource(
  source: string,
  filePath: string,
  packageRoot: string,
  helpers: readonly TaroRenderHelperProfile[] = []
): "rtl" | "other" {
  let syntax;
  try {
    syntax = parse(source, {
      sourceType: "unambiguous",
      plugins: ["typescript", "jsx"],
      errorRecovery: true,
    });
  } catch {
    return "other";
  }

  const matches = (
    specifier: string,
    names?: Array<{ name: string; kind: "default" | "named" }>
  ): boolean =>
    specifier === "@testing-library/react" ||
    helpers.some((helper) => {
      const helperSpecifier = normalizeImport(
        helper.importPath,
        resolve(packageRoot, helper.sourceTestFile)
      );
      return (
        helperSpecifier === normalizeImport(specifier, filePath) &&
        (!names ||
          names.some(
            ({ name, kind }) =>
              name === helper.name && kind === helper.importKind
          ))
      );
    });
  let rtl = false;
  traverse(syntax, {
    ImportDeclaration(path) {
      if (path.node.importKind === "type") return;
      const names = path.node.specifiers.flatMap<{
        name: string;
        kind: "default" | "named";
      }>((specifier) => {
        if (specifier.type === "ImportDefaultSpecifier")
          return [{ name: specifier.local.name, kind: "default" as const }];
        if (
          specifier.type === "ImportSpecifier" &&
          specifier.importKind !== "type"
        ) {
          const name =
            specifier.imported.type === "Identifier"
              ? specifier.imported.name
              : specifier.imported.value;
          return [{ name, kind: "named" as const }];
        }
        return [];
      });
      if (matches(path.node.source.value, names)) {
        rtl = true;
        path.stop();
      }
    },
    CallExpression(path) {
      const { callee, arguments: args } = path.node;
      if (
        ((callee.type === "Identifier" && callee.name === "require") ||
          callee.type === "Import") &&
        args[0]?.type === "StringLiteral" &&
        matches(args[0].value)
      ) {
        rtl = true;
        path.stop();
      }
    },
  });
  return rtl ? "rtl" : "other";
}

export async function readRtlTest(
  filePath: string,
  packageRoot: string,
  helpers: readonly TaroRenderHelperProfile[]
): Promise<Buffer | null> {
  const bytes = await readFile(filePath);
  return classifyTestSource(
    bytes.toString("utf8"),
    filePath,
    packageRoot,
    helpers
  ) === "rtl"
    ? bytes
    : null;
}

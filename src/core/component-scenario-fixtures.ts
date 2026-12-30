/** Resolve fixture imports without evaluating scenario-supplied code. */
import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { z } from "zod";

export const fixtureIdentifier = z
  .string()
  .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/u)
  .refine(
    (name) =>
      !["__proto__", "prototype", "constructor", "default"].includes(name)
  );

export async function fixtureImports(
  root: string,
  outputPath: string,
  file: string | undefined,
  factories: string[],
  importStyle: "esm" | "cjs" = "esm"
): Promise<{ imports: string[]; names: Map<string, string> }> {
  const names = new Map<string, string>();
  if (!factories.length) {
    if (file) throw new Error("Fixture module requires a scenario factory");
    return { imports: [], names };
  }
  if (!file || isAbsolute(file) || !/\.[cm]?[jt]sx?$/u.test(file)) {
    throw new Error(
      "A repo-local fixture module is required for scenario factories"
    );
  }
  const realRoot = await realpath(root);
  const realFile = await realpath(resolve(realRoot, file));
  const local = relative(realRoot, realFile);
  if (
    local.startsWith(".." + sep) ||
    local === ".." ||
    isAbsolute(local) ||
    local.split(sep).includes("node_modules") ||
    !/\.[cm]?[jt]sx?$/u.test(realFile) ||
    !(await stat(realFile)).isFile()
  ) {
    throw new Error("Fixture module must remain inside the owning project");
  }
  const canonicalOutput = resolve(realRoot, relative(root, outputPath));
  const fromOutput = relative(dirname(canonicalOutput), realFile)
    .replace(/\\/gu, "/")
    .replace(/\.[cm]?[jt]sx?$/u, "");
  const importPath = fromOutput.startsWith(".")
    ? fromOutput
    : "./" + fromOutput;
  const imports = [...new Set(factories)].map((name, index) => {
    fixtureIdentifier.parse(name);
    const alias = `scenarioFixture${index}`;
    names.set(name, alias);
    return importStyle === "cjs" ? `${name}: ${alias}` : `${name} as ${alias}`;
  });
  return {
    imports: [
      importStyle === "cjs"
        ? `const { ${imports.join(", ")} } = require(${JSON.stringify(importPath)})`
        : `import { ${imports.join(", ")} } from ${JSON.stringify(importPath)}`,
    ],
    names,
  };
}

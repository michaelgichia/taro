import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveTaroPackageRoot } from "#core/package-root.ts";

async function createMonorepoFixture() {
  const root = await mkdtemp(join(tmpdir(), "taro-package-root-"));
  const dashboardRoot = join(root, "packages", "dashboard");
  const componentPath = join(dashboardRoot, "src", "Button.tsx");

  await mkdir(join(dashboardRoot, "src"), { recursive: true });
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ name: "workspace", workspaces: ["packages/*"] })
  );
  await writeFile(
    join(dashboardRoot, "package.json"),
    JSON.stringify({ name: "@example/dashboard" })
  );
  await writeFile(componentPath, "export function Button() { return null; }\n");

  return { componentPath, dashboardRoot, root };
}

describe("resolveTaroPackageRoot", () => {
  it("resolves the nearest package that owns a target file", async () => {
    const fixture = await createMonorepoFixture();
    const expectedPackageRoot = await realpath(fixture.dashboardRoot);

    await expect(resolveTaroPackageRoot(fixture.componentPath)).resolves.toBe(
      expectedPackageRoot
    );
  });

  it("rejects a monorepo workspace root", async () => {
    const fixture = await createMonorepoFixture();

    await expect(resolveTaroPackageRoot(fixture.root)).rejects.toThrow(
      "Taro configuration is package-owned"
    );
  });

  it("resolves a package when invoked from one of its directories", async () => {
    const fixture = await createMonorepoFixture();
    const expectedPackageRoot = await realpath(fixture.dashboardRoot);

    await expect(
      resolveTaroPackageRoot(join(fixture.dashboardRoot, "src"))
    ).resolves.toBe(expectedPackageRoot);
  });

  it("preserves the caller root for package-less test fixtures", async () => {
    const root = await mkdtemp(join(tmpdir(), "taro-package-less-"));
    const targetDir = join(root, "src");
    const expectedRoot = await realpath(root);
    await mkdir(targetDir);

    await expect(resolveTaroPackageRoot(targetDir, root)).resolves.toBe(
      expectedRoot
    );
  });
});

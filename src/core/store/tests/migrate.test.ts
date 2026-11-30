import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runLoadOrBootstrapStateWorkflow } from "#core/state.ts";
import { safeParseTaroState } from "#core/state.validation.ts";
import { readSnapshots, readTestFiles } from "#core/store/grades.ts";
import { readManifest } from "#core/store/manifest.ts";
import { migrateLegacyState } from "#core/store/migrate.ts";
import { storePaths } from "#core/store/paths.ts";

let root: string;
let legacyContent: Buffer;
const fixtures = new URL("../../../../tests/fixtures/", import.meta.url);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "taro-store-migrate-"));
  await cp(new URL("sample-app/", fixtures), root, {
    recursive: true,
    filter: (path) => basename(path) !== ".taro",
  });
  const paths = storePaths(root);
  await mkdir(paths.root);
  legacyContent = await readFile(
    new URL("state/v2-absolute-paths.json", fixtures)
  );
  await writeFile(paths.legacyState, legacyContent);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("split store migration", () => {
  it("writes stable rows and a repaired backup and preserves history through the facade", async () => {
    const paths = storePaths(root);
    const initial = safeParseTaroState(
      JSON.parse(legacyContent.toString("utf8")),
      root
    );
    if (!initial.success) throw initial.error;
    const expected = {
      files: 2,
      snapshots: 4,
      pathsRepaired: 2,
      pathsNulled: 0,
    };
    await expect(
      migrateLegacyState(root, { dryRun: true })
    ).resolves.toMatchObject(expected);
    expect(await readdir(paths.root)).toEqual(["state.json"]);

    await expect(migrateLegacyState(root)).resolves.toMatchObject(expected);
    expect(await readManifest(root)).toMatchObject({ schemaVersion: 3 });
    await expect(readFile(paths.legacyState)).rejects.toMatchObject({
      code: "ENOENT",
    });
    const backups = await readdir(paths.backup);
    expect(backups).toHaveLength(1);
    const backup = await readFile(join(paths.backup, backups[0]!), "utf8");
    expect(backup).not.toMatch(/\/Users\/someone|C:\\\\Users/u);
    expect(JSON.parse(backup)).toEqual(initial.data);

    const files = await readTestFiles(root);
    const snapshots = await readSnapshots(root);
    expect(files).toHaveLength(2);
    expect(
      files.find((file) => file.testFile.endsWith("/Greeting.test.tsx"))?.source
    ).toEqual({ kind: "component", path: "src/components/Greeting.tsx" });
    expect(snapshots).toHaveLength(4);
    expect(
      snapshots.every(
        (row) =>
          row.rubricVersion === 1 &&
          row.contentHash === null &&
          row.evidence === "code-only"
      )
    ).toBe(true);
    const { state } = await runLoadOrBootstrapStateWorkflow(root);
    expect(Object.keys(state.packages)).toEqual(
      Object.keys(initial.data.packages)
    );
    expect(state.generatedTests).toHaveLength(
      initial.data.generatedTests.length
    );
    await expect(migrateLegacyState(root)).resolves.toBeNull();
  });

  it("rolls back promoted rows when a later destination is blocked", async () => {
    const paths = storePaths(root);
    await writeFile(join(paths.root, "profile"), "unrelated file");

    await expect(migrateLegacyState(root)).rejects.toThrow(
      /Taro migration failed.*Backup:/u
    );
    expect(await readFile(paths.legacyState)).toEqual(legacyContent);
    expect(await readFile(join(paths.root, "profile"), "utf8")).toBe(
      "unrelated file"
    );
    await expect(readFile(paths.testFiles)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(readFile(paths.snapshots)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(readFile(paths.manifest)).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await readdir(paths.backup)).toHaveLength(1);
    expect(
      (await readdir(paths.root)).some((name) => name.startsWith(".migration-"))
    ).toBe(false);
  });

  it("keeps the legacy state when the backup directory points outside the package", async () => {
    const paths = storePaths(root);
    const external = await mkdtemp(join(tmpdir(), "taro-migrate-neighbor-"));
    try {
      await symlink(external, paths.backup, "junction");
      await expect(migrateLegacyState(root)).rejects.toThrow(
        /outside the package root/u
      );
      expect(await readFile(paths.legacyState)).toEqual(legacyContent);
      expect(await readdir(external)).toEqual([]);
      await expect(readManifest(root)).resolves.toBeNull();
    } finally {
      await rm(external, { recursive: true, force: true });
    }
  });
});

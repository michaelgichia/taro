import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { initTaroState, readTaroState } from "#core/state.ts";

const fixtures = new URL("../../../tests/fixtures/", import.meta.url);

describe("legacy state history path repair", () => {
  it("relocates POSIX and Windows paths, retains relative paths, and drops unmatched tests", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "taro-repair-state-"));
    try {
      await cp(new URL("sample-app/", fixtures), projectRoot, {
        recursive: true,
        filter: (path) => basename(path) !== ".taro",
      });
      const state = JSON.parse(
        await readFile(
          new URL("state/v2-absolute-paths.json", fixtures),
          "utf8"
        )
      );
      state.generatedTests[0].testFile =
        "/Users/someone/work/sample-app/src/components/tests/Greeting.test.tsx";
      state.generatedTests.push(
        {
          ...state.generatedTests[0],
          recordingFile: "/Users/someone/work/sample-app/NoSuchComponent.tsx",
          testFile: "src/components/tests/Greeting.test.tsx",
        },
        {
          ...state.generatedTests[0],
          testFile: "/Users/someone/work/sample-app/NoSuchTest.test.tsx",
        }
      );
      await mkdir(join(projectRoot, ".taro"));
      await writeFile(
        join(projectRoot, ".taro", "state.json"),
        JSON.stringify(state)
      );

      const repaired = await readTaroState(projectRoot);

      expect(
        repaired?.generatedTests.map(({ recordingFile }) => recordingFile)
      ).toEqual([
        "src/components/Greeting.tsx",
        "src/components/Form.tsx",
        "src/components/Greeting.tsx",
        null,
        null,
      ]);
      expect(repaired?.generatedTests[0]?.testFile).toBe(
        "src/components/tests/Greeting.test.tsx"
      );
      expect(repaired?.generatedTests).toHaveLength(5);
      const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      try {
        await initTaroState(projectRoot);
        expect(stderr).toHaveBeenCalledWith(
          "[taro] Dropped a .taro/state.json history record whose test file could not be matched to the package.\n"
        );
      } finally {
        stderr.mockRestore();
      }
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
